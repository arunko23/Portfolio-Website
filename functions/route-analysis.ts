import {
  AuthEnv,
  errorResponse,
  getSessionUser,
  isDeveloperAuthorized,
  jsonResponse,
} from "./_shared/auth";
import { ensureAppTables, normalizeIsoTimestamp } from "./_shared/db";
import {
  ensureV2TrackTables,
  getTodayNptDate,
  shiftNptDate,
} from "./_shared/v2track";

interface AiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

interface RouteAnalysisEnv extends AuthEnv {
  DB: D1Database;
  AI?: AiBinding;
}

interface LatLngPoint {
  lat: number;
  lng: number;
}

interface TrackRow {
  esn: string;
  unit_id: string;
  v2_trip_id: number;
  pos_time: string;
  lat: number;
  lng: number;
  alt: number | null;
}

interface StopInput {
  name?: string;
  lat: number;
  lng: number;
}

interface SubmissionRow {
  id: number;
  location_id: number;
  location_name: string;
  lat: number;
  lng: number;
  pic: string;
  obstacle_risk: string;
  burnout_risk: string;
  animal_risk: string;
  security_risk: string;
  size_risk: string;
  remarks: string | null;
  image_url: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string | null;
}

interface HtLineRow {
  id: number;
  name: string;
  lat1: number;
  lng1: number;
  lat2: number;
  lng2: number;
  points: string | null;
  created_by_name: string | null;
  created_at: string;
}

interface CableRow {
  id: number;
  name: string | null;
  line_group: string | null;
  coordinates: string;
}

interface BirdStrikeRow {
  id: number;
  title: string | null;
  location_name: string | null;
  lat: number;
  lng: number;
  altitude: string | null;
  bird_type: string | null;
  bird_count: string | null;
  description: string | null;
  created_by_name: string | null;
  created_at: string;
}

interface ScheduleRow {
  id: number;
  flight_date: string;
  aircraft: string;
  pilot_name: string;
  from_location: string;
  to_location: string;
  route_stops_json: string | null;
  flight_time: string | null;
  notes: string | null;
}

const EARTH_RADIUS_KM = 6371;
const DEG_TO_RAD = Math.PI / 180;
const KM_PER_DEG_LAT = 111.32;

function haversineKm(a: LatLngPoint, b: LatLngPoint): number {
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

function makeProjector(refLat: number, refLng: number) {
  const cosLat = Math.max(0.2, Math.cos(refLat * DEG_TO_RAD));
  const kmPerDegLng = KM_PER_DEG_LAT * cosLat;
  return {
    toXY(p: LatLngPoint): [number, number] {
      return [(p.lng - refLng) * kmPerDegLng, (p.lat - refLat) * KM_PER_DEG_LAT];
    },
    toLatLng(x: number, y: number): LatLngPoint {
      return {
        lat: refLat + y / KM_PER_DEG_LAT,
        lng: refLng + x / kmPerDegLng,
      };
    },
  };
}

function pointToSegmentDistXY(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): { dist: number; t: number; cx: number; cy: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) {
    const dist = Math.hypot(px - ax, py - ay);
    return { dist, t: 0, cx: ax, cy: ay };
  }
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return { dist: Math.hypot(px - cx, py - cy), t, cx, cy };
}

function orient2D(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number
): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function segmentsIntersectXY(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): { intersects: boolean; ix?: number; iy?: number } {
  const o1 = orient2D(ax, ay, bx, by, cx, cy);
  const o2 = orient2D(ax, ay, bx, by, dx, dy);
  const o3 = orient2D(cx, cy, dx, dy, ax, ay);
  const o4 = orient2D(cx, cy, dx, dy, bx, by);

  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
    const denom = (ax - bx) * (cy - dy) - (ay - by) * (cx - dx);
    if (Math.abs(denom) > 1e-12) {
      const t = ((ax - cx) * (cy - dy) - (ay - cy) * (cx - dx)) / denom;
      return { intersects: true, ix: ax + t * (bx - ax), iy: ay + t * (by - ay) };
    }
    return { intersects: true, ix: (cx + dx) / 2, iy: (cy + dy) / 2 };
  }
  return { intersects: false };
}

function segmentToSegmentDistXY(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): { dist: number; crosses: boolean; px: number; py: number } {
  const inter = segmentsIntersectXY(ax, ay, bx, by, cx, cy, dx, dy);
  if (inter.intersects) {
    return { dist: 0, crosses: true, px: inter.ix ?? ax, py: inter.iy ?? ay };
  }
  const r1 = pointToSegmentDistXY(ax, ay, cx, cy, dx, dy);
  const r2 = pointToSegmentDistXY(bx, by, cx, cy, dx, dy);
  const r3 = pointToSegmentDistXY(cx, cy, ax, ay, bx, by);
  const r4 = pointToSegmentDistXY(dx, dy, ax, ay, bx, by);

  let best = { dist: r1.dist, px: r1.cx, py: r1.cy };
  if (r2.dist < best.dist) best = { dist: r2.dist, px: r2.cx, py: r2.cy };
  if (r3.dist < best.dist) best = { dist: r3.dist, px: cx, py: cy };
  if (r4.dist < best.dist) best = { dist: r4.dist, px: dx, py: dy };
  return { ...best, crosses: false };
}

function distanceToPolylineXY(
  px: number,
  py: number,
  routeXY: [number, number][],
  cumKm: number[]
): { distKm: number; alongKm: number } {
  let minDist = Infinity;
  let bestAlong = 0;
  for (let i = 0; i < routeXY.length - 1; i++) {
    const [ax, ay] = routeXY[i];
    const [bx, by] = routeXY[i + 1];
    const res = pointToSegmentDistXY(px, py, ax, ay, bx, by);
    if (res.dist < minDist) {
      minDist = res.dist;
      const segLen = cumKm[i + 1] - cumKm[i];
      bestAlong = cumKm[i] + res.t * segLen;
    }
  }
  return { distKm: minDist, alongKm: bestAlong };
}

function polylineDistanceToRouteXY(
  lineXY: [number, number][],
  routeXY: [number, number][],
  cumKm: number[]
): { distKm: number; crosses: boolean; alongKm: number; closestXY: [number, number] } {
  let minDist = Infinity;
  let crosses = false;
  let bestAlong = 0;
  let closestXY: [number, number] = lineXY[0] || [0, 0];

  for (let i = 0; i < lineXY.length - 1; i++) {
    const [cx, cy] = lineXY[i];
    const [dx, dy] = lineXY[i + 1];
    for (let j = 0; j < routeXY.length - 1; j++) {
      const [ax, ay] = routeXY[j];
      const [bx, by] = routeXY[j + 1];
      const res = segmentToSegmentDistXY(ax, ay, bx, by, cx, cy, dx, dy);
      if (res.crosses) {
        const segProj = pointToSegmentDistXY(res.px, res.py, ax, ay, bx, by);
        const alongKm = cumKm[j] + segProj.t * (cumKm[j + 1] - cumKm[j]);
        return { distKm: 0, crosses: true, alongKm, closestXY: [res.px, res.py] };
      }
      if (res.dist < minDist) {
        minDist = res.dist;
        closestXY = [res.px, res.py];
        const segProj = pointToSegmentDistXY(res.px, res.py, ax, ay, bx, by);
        bestAlong = cumKm[j] + segProj.t * (cumKm[j + 1] - cumKm[j]);
      }
    }
  }
  return { distKm: minDist, crosses, alongKm: bestAlong, closestXY };
}

function rdpSimplify(points: LatLngPoint[], toleranceKm: number): LatLngPoint[] {
  if (points.length <= 2) return points;
  const proj = makeProjector(points[0].lat, points[0].lng);
  const xy = points.map((p) => proj.toXY(p));
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;
    let maxDist = -1;
    let splitIdx = -1;
    const [ax, ay] = xy[start];
    const [bx, by] = xy[end];
    for (let i = start + 1; i < end; i++) {
      const [px, py] = xy[i];
      const { dist } = pointToSegmentDistXY(px, py, ax, ay, bx, by);
      if (dist > maxDist) {
        maxDist = dist;
        splitIdx = i;
      }
    }
    if (maxDist > toleranceKm && splitIdx !== -1) {
      keep[splitIdx] = 1;
      stack.push([start, splitIdx], [splitIdx, end]);
    }
  }

  const out: LatLngPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) out.push(points[i]);
  }
  return out;
}

function computePolylineLengthKm(points: LatLngPoint[]): number {
  let sum = 0;
  for (let i = 0; i < points.length - 1; i++) {
    sum += haversineKm(points[i], points[i + 1]);
  }
  return sum;
}

function riskRank(r: string): number {
  const s = String(r || "").toLowerCase();
  if (s === "high") return 3;
  if (s === "medium") return 2;
  return 1;
}

function computeOverallRisk(s: SubmissionRow): "High" | "Medium" | "Low" {
  const maxR = Math.max(
    riskRank(s.obstacle_risk),
    riskRank(s.burnout_risk),
    riskRank(s.animal_risk),
    riskRank(s.security_risk),
    riskRank(s.size_risk)
  );
  if (maxR >= 3) return "High";
  if (maxR >= 2) return "Medium";
  return "Low";
}

function parseOptionalCoord(v: unknown, min: number, max: number): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return Math.round(n * 1_000_000) / 1_000_000;
}

async function checkFleetAccess(request: Request, env: RouteAnalysisEnv): Promise<boolean> {
  if (isDeveloperAuthorized(request, env)) return true;
  const user = await getSessionUser(request, env);
  return Boolean(user && (user.role === "authorizer" || user.fleet_access === 1));
}

async function matchHistoricalLeg(
  db: D1Database,
  start: LatLngPoint,
  end: LatLngPoint
): Promise<{
  points: LatLngPoint[];
  source: "historical" | "direct";
  matchedFlights: number;
  bestUnitId: string | null;
  bestDate: string | null;
  avgAltM: number | null;
  maxAltM: number | null;
  altTracks: LatLngPoint[][];
}> {
  const directDistKm = haversineKm(start, end);
  if (directDistKm < 0.3) {
    return {
      points: [start, end],
      source: "direct",
      matchedFlights: 0,
      bestUnitId: null,
      bestDate: null,
      avgAltM: null,
      maxAltM: null,
      altTracks: [],
    };
  }

  const padLat = Math.max(0.22, Math.min(0.65, (directDistKm * 0.3) / KM_PER_DEG_LAT));
  const avgLat = (start.lat + end.lat) / 2;
  const kmPerDegLng = Math.max(20, KM_PER_DEG_LAT * Math.cos(avgLat * DEG_TO_RAD));
  const padLng = Math.max(0.25, Math.min(0.75, (directDistKm * 0.3) / kmPerDegLng));

  const minLat = Math.min(start.lat, end.lat) - padLat;
  const maxLat = Math.max(start.lat, end.lat) + padLat;
  const minLng = Math.min(start.lng, end.lng) - padLng;
  const maxLng = Math.max(start.lng, end.lng) + padLng;

  const cutoffIso = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000).toISOString();

  const { results } = await db
    .prepare(
      `SELECT esn, unit_id, v2_trip_id, pos_time, lat, lng, alt
       FROM v2track_positions
       WHERE pos_time >= ?
         AND lat BETWEEN ? AND ?
         AND lng BETWEEN ? AND ?
       ORDER BY pos_time DESC
       LIMIT 9000`
    )
    .bind(cutoffIso, minLat, maxLat, minLng, maxLng)
    .all<TrackRow>();

  const rows = results || [];
  if (rows.length < 4) {
    return {
      points: [start, end],
      source: "direct",
      matchedFlights: 0,
      bestUnitId: null,
      bestDate: null,
      avgAltM: null,
      maxAltM: null,
      altTracks: [],
    };
  }

  // Group into chronological flight segments by (esn, v2_trip_id) and split on large time gaps (> 25m)
  const grouped = new Map<string, TrackRow[]>();
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (!Number.isFinite(r.lat) || !Number.isFinite(r.lng)) continue;
    const key = `${r.esn}#${r.v2_trip_id || 0}`;
    const arr = grouped.get(key);
    if (arr) arr.push(r);
    else grouped.set(key, [r]);
  }

  const trips: TrackRow[][] = [];
  for (const rawTrip of grouped.values()) {
    let cur: TrackRow[] = [];
    for (const pt of rawTrip) {
      if (cur.length > 0) {
        const prev = cur[cur.length - 1];
        const gapMs = Date.parse(pt.pos_time) - Date.parse(prev.pos_time);
        const jumpKm = haversineKm(prev, pt);
        if (gapMs > 25 * 60 * 1000 || jumpKm > 45) {
          if (cur.length >= 2) trips.push(cur);
          cur = [];
        }
      }
      cur.push(pt);
    }
    if (cur.length >= 2) trips.push(cur);
  }

  const searchRadiusKm = Math.min(8.5, Math.max(3.5, directDistKm * 0.14));

  interface Candidate {
    points: LatLngPoint[];
    score: number;
    unitId: string;
    posTime: string;
    alts: number[];
    rawLenKm: number;
  }
  const candidates: Candidate[] = [];

  for (const trip of trips) {
    let bestStartIdx = -1;
    let bestStartDist = Infinity;
    let bestEndIdx = -1;
    let bestEndDist = Infinity;

    for (let i = 0; i < trip.length; i++) {
      const p = trip[i];
      const dA = haversineKm(start, p);
      if (dA < bestStartDist) {
        bestStartDist = dA;
        bestStartIdx = i;
      }
      const dB = haversineKm(end, p);
      if (dB < bestEndDist) {
        bestEndDist = dB;
        bestEndIdx = i;
      }
    }

    if (
      bestStartIdx === -1 ||
      bestEndIdx === -1 ||
      bestStartIdx === bestEndIdx ||
      bestStartDist > searchRadiusKm ||
      bestEndDist > searchRadiusKm
    ) {
      continue;
    }

    const forward = bestStartIdx < bestEndIdx;
    const lo = Math.min(bestStartIdx, bestEndIdx);
    const hi = Math.max(bestStartIdx, bestEndIdx);
    const slice = trip.slice(lo, hi + 1);
    if (!forward) slice.reverse();

    if (slice.length < 2) continue;
    const pts: LatLngPoint[] = slice.map((r) => ({ lat: r.lat, lng: r.lng }));
    const rawLenKm = computePolylineLengthKm(pts);
    if (rawLenKm < directDistKm * 0.7 || rawLenKm > Math.max(directDistKm * 2.4, directDistKm + 25)) {
      continue;
    }

    const alts = slice
      .map((r) => (r.alt !== null && Number.isFinite(Number(r.alt)) ? Number(r.alt) : null))
      .filter((a): a is number => a !== null && a > 50 && a < 10000);

    // Lower score = better match: prioritize endpoint tightness + curved detail + slight recency bonus
    const ageDays = Math.max(0, (Date.now() - Date.parse(slice[slice.length - 1].pos_time)) / 86400000);
    const detailBonus = Math.min(2.5, slice.length * 0.12);
    const score = bestStartDist + bestEndDist + ageDays * 0.015 - detailBonus;

    candidates.push({
      points: pts,
      score,
      unitId: slice[slice.length - 1].unit_id,
      posTime: slice[slice.length - 1].pos_time,
      alts,
      rawLenKm,
    });
  }

  if (candidates.length === 0) {
    return {
      points: [start, end],
      source: "direct",
      matchedFlights: 0,
      bestUnitId: null,
      bestDate: null,
      avgAltM: null,
      maxAltM: null,
      altTracks: [],
    };
  }

  candidates.sort((a, b) => a.score - b.score);
  const best = candidates[0];

  let simplified = rdpSimplify(best.points, 0.25);
  if (simplified.length > 80) {
    simplified = rdpSimplify(best.points, 0.6);
  }
  if (haversineKm(start, simplified[0]) > 0.15) {
    simplified = [start, ...simplified];
  } else {
    simplified[0] = start;
  }
  if (haversineKm(end, simplified[simplified.length - 1]) > 0.15) {
    simplified = [...simplified, end];
  } else {
    simplified[simplified.length - 1] = end;
  }

  const allAlts = candidates.slice(0, 5).flatMap((c) => c.alts);
  const avgAltM = allAlts.length > 0 ? Math.round(allAlts.reduce((s, v) => s + v, 0) / allAlts.length) : null;
  const maxAltM = allAlts.length > 0 ? Math.round(Math.max(...allAlts)) : null;

  const altTracks = candidates.slice(1, 4).map((c) => {
    const s = rdpSimplify(c.points, 0.4);
    return s.length > 60 ? rdpSimplify(c.points, 0.9) : s;
  });

  return {
    points: simplified,
    source: "historical",
    matchedFlights: candidates.length,
    bestUnitId: best.unitId,
    bestDate: normalizeIsoTimestamp(best.posTime) || best.posTime,
    avgAltM,
    maxAltM,
    altTracks,
  };
}

interface HelipadCandidateRow {
  id: number;
  name: string;
  lat: number;
  lng: number;
}

async function suggestAiValleyPath(
  db: D1Database,
  ai: AiBinding,
  start: { name: string; lat: number; lng: number },
  end: { name: string; lat: number; lng: number }
): Promise<LatLngPoint[] | null> {
  const directKm = haversineKm(start, end);
  if (directKm < 15) return null;

  const avgLat = (start.lat + end.lat) / 2;
  const latPad = Math.max(0.18, Math.min(0.6, (directKm * 0.25) / KM_PER_DEG_LAT));
  const lngPad = Math.max(0.22, Math.min(0.75, (directKm * 0.25) / Math.max(20, KM_PER_DEG_LAT * Math.cos(avgLat * DEG_TO_RAD))));

  let rows: HelipadCandidateRow[] = [];
  try {
    const res = await db
      .prepare(
        `SELECT id, name, lat, lng
         FROM helipads
         WHERE lat BETWEEN ? AND ?
           AND lng BETWEEN ? AND ?
         LIMIT 180`
      )
      .bind(
        Math.min(start.lat, end.lat) - latPad,
        Math.max(start.lat, end.lat) + latPad,
        Math.min(start.lng, end.lng) - lngPad,
        Math.max(start.lng, end.lng) + lngPad
      )
      .all<HelipadCandidateRow>();
    rows = res.results || [];
  } catch {
    return null;
  }
  if (rows.length === 0) return null;

  const proj = makeProjector(avgLat, (start.lng + end.lng) / 2);
  const [ax, ay] = proj.toXY(start);
  const [bx, by] = proj.toXY(end);
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1) return null;

  const maxOffKm = Math.max(12, Math.min(45, directKm * 0.28));
  const candidates: (HelipadCandidateRow & { t: number; offKm: number })[] = [];
  for (const r of rows) {
    if (haversineKm(start, r) < 3 || haversineKm(end, r) < 3) continue;
    const [px, py] = proj.toXY(r);
    const t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
    if (t <= 0.08 || t >= 0.92) continue;
    const cx = ax + t * dx;
    const cy = ay + t * dy;
    const offKm = Math.hypot(px - cx, py - cy);
    if (offKm <= maxOffKm) {
      candidates.push({ ...r, t, offKm });
    }
  }
  if (candidates.length === 0) return null;

  // Keep up to 32 closest/best-distributed valley candidates sorted from start -> end
  candidates.sort((u, v) => u.offKm - v.offKm);
  const trimmed = candidates.slice(0, 32).sort((u, v) => u.t - v.t);
  const byId = new Map<number, HelipadCandidateRow>();
  for (const c of trimmed) byId.set(c.id, c);

  const systemPrompt =
    "You are a Nepal helicopter VFR route planner. Pick 0 to 5 REAL intermediate waypoint IDs ONLY from the provided helipad list that form a realistic valley/corridor route from start to destination (avoid high ridges when valley helipads exist). Return ONLY valid JSON: {\"waypointIds\":[id1,id2,...]} with no extra text.";
  const userPayload = {
    from: start.name,
    to: end.name,
    directKm: Math.round(directKm * 10) / 10,
    candidates: trimmed.map((c) => ({
      id: c.id,
      name: c.name,
      progressPct: Math.round(c.t * 100),
      offsetKm: Math.round(c.offKm * 10) / 10,
    })),
  };

  try {
    const aiRes = (await ai.run("@cf/meta/llama-3.1-8b-instruct", {
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: JSON.stringify(userPayload) },
      ],
      max_tokens: 180,
      temperature: 0.15,
    })) as { response?: string };

    const rawText = String(aiRes?.response || "").replace(/```json/gi, "```").replace(/```/g, "").trim();
    const sIdx = rawText.indexOf("{");
    const eIdx = rawText.lastIndexOf("}");
    if (sIdx === -1 || eIdx <= sIdx) return null;
    const parsed = JSON.parse(rawText.slice(sIdx, eIdx + 1)) as { waypointIds?: unknown[] };
    if (!Array.isArray(parsed.waypointIds) || parsed.waypointIds.length === 0) return null;

    const chosen: LatLngPoint[] = [];
    let lastT = 0;
    const seen = new Set<number>();
    for (const rawId of parsed.waypointIds.slice(0, 6)) {
      const id = Number(rawId);
      if (!byId.has(id) || seen.has(id)) continue;
      const wp = trimmed.find((c) => c.id === id);
      if (!wp || wp.t <= lastT) continue; // enforce strictly forward progression
      seen.add(id);
      lastT = wp.t;
      chosen.push({ lat: wp.lat, lng: wp.lng });
    }
    if (chosen.length === 0) return null;

    const fullPath = [start, ...chosen, end];
    if (computePolylineLengthKm(fullPath) > directKm * 1.85) return null;
    return fullPath;
  } catch {
    return null;
  }
}

export const onRequestGet: PagesFunction<RouteAnalysisEnv> = async (context) => {
  const { request, env } = context;
  try {
    await ensureAppTables(env.DB);
    const hasFleet = await checkFleetAccess(request, env);
    if (!hasFleet) {
      return errorResponse("Approved Live Fleet or Approver access required to view flight schedules.", 403);
    }

    // Ensure viber_flight_schedules exists safely
    await env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS viber_flight_schedules (
        id               INTEGER PRIMARY KEY AUTOINCREMENT,
        flight_date      TEXT NOT NULL,
        aircraft         TEXT NOT NULL,
        pilot_name       TEXT NOT NULL,
        from_location    TEXT NOT NULL,
        to_location      TEXT NOT NULL,
        route_stops_json TEXT,
        flight_time      TEXT,
        notes            TEXT,
        created_by_name  TEXT,
        created_at       TEXT NOT NULL,
        updated_at       TEXT
      )
    `).run();

    const url = new URL(request.url);
    const scheduleIdParam = url.searchParams.get("scheduleId");
    const dateParam = url.searchParams.get("date")?.trim();

    let rows: ScheduleRow[] = [];
    if (scheduleIdParam && Number.isFinite(Number(scheduleIdParam))) {
      const row = await env.DB.prepare(
        `SELECT id, flight_date, aircraft, pilot_name, from_location, to_location,
                route_stops_json, flight_time, notes
         FROM viber_flight_schedules
         WHERE id = ?`
      )
        .bind(Number(scheduleIdParam))
        .first<ScheduleRow>();
      if (row) rows = [row];
    } else if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      const { results } = await env.DB.prepare(
        `SELECT id, flight_date, aircraft, pilot_name, from_location, to_location,
                route_stops_json, flight_time, notes
         FROM viber_flight_schedules
         WHERE flight_date = ?
         ORDER BY COALESCE(flight_time, '99:99') ASC, id ASC`
      )
        .bind(dateParam)
        .all<ScheduleRow>();
      rows = results || [];
    } else {
      const todayNpt = getTodayNptDate();
      const fromDate = shiftNptDate(todayNpt, -7);
      const { results } = await env.DB.prepare(
        `SELECT id, flight_date, aircraft, pilot_name, from_location, to_location,
                route_stops_json, flight_time, notes
         FROM viber_flight_schedules
         WHERE flight_date >= ?
         ORDER BY flight_date DESC, COALESCE(flight_time, '99:99') ASC, id ASC
         LIMIT 60`
      )
        .bind(fromDate)
        .all<ScheduleRow>();
      rows = results || [];
    }

    const schedules = rows.map((r) => {
      let stops: { name: string; lat: number | null; lng: number | null }[] = [];
      if (r.route_stops_json) {
        try {
          const parsed = JSON.parse(r.route_stops_json);
          if (Array.isArray(parsed)) {
            stops = parsed
              .filter((s) => s && typeof s === "object" && String(s.name || "").trim())
              .map((s) => ({
                name: String(s.name).trim(),
                lat: parseOptionalCoord(s.lat, -90, 90),
                lng: parseOptionalCoord(s.lng, -180, 180),
              }));
          }
        } catch {
          stops = [];
        }
      }
      if (stops.length < 2) {
        stops = [
          { name: r.from_location, lat: null, lng: null },
          { name: r.to_location, lat: null, lng: null },
        ];
      }
      return {
        id: r.id,
        flight_date: r.flight_date,
        aircraft: r.aircraft,
        pilot_name: r.pilot_name,
        from_location: r.from_location,
        to_location: r.to_location,
        flight_time: r.flight_time,
        notes: r.notes,
        stops,
      };
    });

    return jsonResponse({
      todayNpt: getTodayNptDate(),
      tomorrowNpt: shiftNptDate(getTodayNptDate(), 1),
      schedules,
    });
  } catch (err) {
    console.error("route-analysis GET error:", err);
    return errorResponse("Failed to load flight schedules", 500);
  }
};

export const onRequestPost: PagesFunction<RouteAnalysisEnv> = async (context) => {
  const { request, env } = context;
  try {
    await ensureAppTables(env.DB);
    const body = (await request.json().catch(() => ({}))) as {
      stops?: StopInput[];
      corridorKm?: number;
      exactPath?: boolean;
    };
    const exactPath = Boolean(body.exactPath);

    const rawStops = Array.isArray(body.stops) ? body.stops : [];
    const stops: { name: string; lat: number; lng: number }[] = [];
    for (const s of rawStops) {
      const lat = parseOptionalCoord(s?.lat, -90, 90);
      const lng = parseOptionalCoord(s?.lng, -180, 180);
      if (lat !== null && lng !== null) {
        stops.push({
          name: String(s?.name || `Stop ${stops.length + 1}`).trim(),
          lat,
          lng,
        });
      }
    }

    if (stops.length < 2) {
      return errorResponse("At least 2 stops with valid coordinates are required.", 400);
    }

    const reqCorridor = Number(body.corridorKm);
    const corridorKm = Number.isFinite(reqCorridor)
      ? Math.max(1, Math.min(20, Math.round(reqCorridor * 2) / 2))
      : 5.5;

    const hasFleetAccess = await checkFleetAccess(request, env);
    if (hasFleetAccess) {
      await ensureV2TrackTables(env.DB);
    }

    // Build route leg by leg (historical track matching first, then grounded AI valley waypoints if no DB track)
    const routePoints: LatLngPoint[] = [];
    const altTracks: LatLngPoint[][] = [];
    const legSummaries: {
      from: string;
      to: string;
      source: "historical" | "ai" | "direct";
      matchedFlights: number;
      distanceKm: number;
      directKm: number;
      bestUnitId: string | null;
      bestDate: string | null;
      avgAltM: number | null;
      maxAltM: number | null;
    }[] = [];

    let totalMatchedFlights = 0;
    let directDistanceKm = 0;
    const avgAlts: number[] = [];
    const maxAlts: number[] = [];

    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i];
      const b = stops[i + 1];
      const directKm = haversineKm(a, b);
      directDistanceKm += directKm;

      let legRes = {
        points: [a, b] as LatLngPoint[],
        source: "direct" as "historical" | "ai" | "direct",
        matchedFlights: 0,
        bestUnitId: null as string | null,
        bestDate: null as string | null,
        avgAltM: null as number | null,
        maxAltM: null as number | null,
        altTracks: [] as LatLngPoint[][],
      };

      if (hasFleetAccess && !exactPath) {
        try {
          legRes = await matchHistoricalLeg(env.DB, a, b);
        } catch (err) {
          console.error("Historical leg match error:", err);
        }
      }

      // Grounded AI valley waypoint routing when no historical DB track matched
      if (!exactPath && legRes.source === "direct" && env.AI && typeof env.AI.run === "function") {
        const aiPts = await suggestAiValleyPath(env.DB, env.AI, a, b);
        if (aiPts && aiPts.length >= 3) {
          legRes = {
            ...legRes,
            points: aiPts,
            source: "ai",
          };
        }
      }

      if (i === 0) {
        routePoints.push(...legRes.points);
      } else {
        routePoints.push(...legRes.points.slice(1));
      }
      if (legRes.altTracks.length > 0) {
        altTracks.push(...legRes.altTracks);
      }
      totalMatchedFlights += legRes.matchedFlights;
      if (legRes.avgAltM !== null) avgAlts.push(legRes.avgAltM);
      if (legRes.maxAltM !== null) maxAlts.push(legRes.maxAltM);

      legSummaries.push({
        from: a.name,
        to: b.name,
        source: legRes.source,
        matchedFlights: legRes.matchedFlights,
        distanceKm: Math.round(computePolylineLengthKm(legRes.points) * 10) / 10,
        directKm: Math.round(directKm * 10) / 10,
        bestUnitId: legRes.bestUnitId,
        bestDate: legRes.bestDate,
        avgAltM: legRes.avgAltM,
        maxAltM: legRes.maxAltM,
      });
    }

    const histLegs = legSummaries.filter((l) => l.source === "historical").length;
    const aiLegs = legSummaries.filter((l) => l.source === "ai").length;
    const routeSource: "historical" | "ai" | "mixed" | "direct" =
      histLegs === legSummaries.length
        ? "historical"
        : aiLegs === legSummaries.length
          ? "ai"
          : (histLegs > 0 || aiLegs > 0)
            ? "mixed"
            : "direct";

    // Build local projection centered on route midpoint for accurate corridor math
    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    for (const p of routePoints) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }
    const refLat = (minLat + maxLat) / 2;
    const refLng = (minLng + maxLng) / 2;
    const proj = makeProjector(refLat, refLng);
    const routeXY = routePoints.map((p) => proj.toXY(p));
    const cumKm: number[] = [0];
    for (let i = 1; i < routePoints.length; i++) {
      cumKm.push(cumKm[i - 1] + haversineKm(routePoints[i - 1], routePoints[i]));
    }
    const totalDistanceKm = cumKm[cumKm.length - 1] || 0;

    // Bounding box padded by corridor + safety margin for fast pre-filtering
    const latPad = (corridorKm + 2) / KM_PER_DEG_LAT;
    const lngPad = (corridorKm + 2) / Math.max(20, KM_PER_DEG_LAT * Math.cos(refLat * DEG_TO_RAD));
    const boxMinLat = minLat - latPad;
    const boxMaxLat = maxLat + latPad;
    const boxMinLng = minLng - lngPad;
    const boxMaxLng = maxLng + lngPad;

    // Fetch all hazard datasets in parallel
    const [subsRes, htRes, birdRes, cableRes] = await Promise.all([
      env.DB.prepare(
        `SELECT s.id, s.location_id, l.name AS location_name, l.lat, l.lng,
                s.pic, o.name AS obstacle_risk, b.name AS burnout_risk,
                a.name AS animal_risk, se.name AS security_risk, si.name AS size_risk,
                s.remarks, s.image_url, s.created_by_name, s.created_at, s.updated_at
         FROM submissions s
         JOIN locations l ON s.location_id = l.id
         JOIN risks o ON s.obstacle_risk_id = o.id
         JOIN risks b ON s.burnout_risk_id = b.id
         JOIN risks a ON s.animal_risk_id = a.id
         JOIN risks se ON s.security_risk_id = se.id
         JOIN risks si ON s.size_risk_id = si.id
         WHERE l.lat BETWEEN ? AND ? AND l.lng BETWEEN ? AND ?`
      )
        .bind(boxMinLat, boxMaxLat, boxMinLng, boxMaxLng)
        .all<SubmissionRow>(),

      env.DB.prepare(
        `SELECT id, name, lat1, lng1, lat2, lng2, points, created_by_name, created_at
         FROM ht_lines`
      ).all<HtLineRow>(),

      env.DB.prepare(
        `SELECT id, title, location_name, lat, lng, altitude, bird_type, bird_count,
                description, created_by_name, created_at
         FROM bird_strikes
         WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?`
      )
        .bind(boxMinLat, boxMaxLat, boxMinLng, boxMaxLng)
        .all<BirdStrikeRow>(),

      env.DB.prepare(
        `SELECT id, name, line_group, coordinates FROM cable_lines`
      )
        .all<CableRow>()
        .catch(() => ({ results: [] as CableRow[] })),
    ]);

    // 1. Sector hazard logs within corridor
    const hazards = [];
    for (const s of subsRes.results || []) {
      const [px, py] = proj.toXY({ lat: s.lat, lng: s.lng });
      const { distKm, alongKm } = distanceToPolylineXY(px, py, routeXY, cumKm);
      if (distKm <= corridorKm) {
        hazards.push({
          id: s.id,
          location_name: s.location_name,
          lat: s.lat,
          lng: s.lng,
          pic: s.pic,
          obstacle_risk: s.obstacle_risk,
          burnout_risk: s.burnout_risk,
          animal_risk: s.animal_risk,
          security_risk: s.security_risk,
          size_risk: s.size_risk,
          overallRisk: computeOverallRisk(s),
          remarks: s.remarks || "",
          image_url: s.image_url || null,
          distanceKm: Math.round(distKm * 100) / 100,
          alongKm: Math.round(alongKm * 10) / 10,
          created_by_name: s.created_by_name || null,
          created_at: normalizeIsoTimestamp(s.created_at) || s.created_at,
          updated_at: normalizeIsoTimestamp(s.updated_at),
        });
      }
    }
    hazards.sort((a, b) => riskRank(b.overallRisk) - riskRank(a.overallRisk) || a.distanceKm - b.distanceKm);

    // 2. User-logged HT lines intersecting or within corridor
    const htLines = [];
    for (const l of htRes.results || []) {
      let pts: LatLngPoint[] | null = null;
      if (l.points) {
        try {
          const parsed = JSON.parse(l.points);
          if (Array.isArray(parsed) && parsed.length >= 2) {
            pts = parsed
              .filter((p) => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)))
              .map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }));
          }
        } catch {
          pts = null;
        }
      }
      if (!pts || pts.length < 2) {
        pts = [
          { lat: l.lat1, lng: l.lng1 },
          { lat: l.lat2, lng: l.lng2 },
        ];
      }

      // Quick bbox pre-check
      let lMinLat = Infinity, lMaxLat = -Infinity, lMinLng = Infinity, lMaxLng = -Infinity;
      for (const p of pts) {
        if (p.lat < lMinLat) lMinLat = p.lat;
        if (p.lat > lMaxLat) lMaxLat = p.lat;
        if (p.lng < lMinLng) lMinLng = p.lng;
        if (p.lng > lMaxLng) lMaxLng = p.lng;
      }
      if (lMaxLat < boxMinLat || lMinLat > boxMaxLat || lMaxLng < boxMinLng || lMinLng > boxMaxLng) {
        continue;
      }

      const lineXY = pts.map((p) => proj.toXY(p));
      const dRes = polylineDistanceToRouteXY(lineXY, routeXY, cumKm);
      if (dRes.distKm <= corridorKm) {
        const focus = proj.toLatLng(dRes.closestXY[0], dRes.closestXY[1]);
        htLines.push({
          id: l.id,
          name: l.name || "Unnamed HT Line",
          crossesRoute: dRes.crosses,
          distanceKm: Math.round(dRes.distKm * 100) / 100,
          alongKm: Math.round(dRes.alongKm * 10) / 10,
          closestPoint: {
            lat: Math.round(focus.lat * 1_000_000) / 1_000_000,
            lng: Math.round(focus.lng * 1_000_000) / 1_000_000,
          },
          points: pts,
          created_by_name: l.created_by_name || null,
          created_at: normalizeIsoTimestamp(l.created_at) || l.created_at,
        });
      }
    }
    htLines.sort((a, b) => Number(b.crossesRoute) - Number(a.crossesRoute) || a.distanceKm - b.distanceKm);

    // 3. National / KMZ cable_lines intersecting or within corridor
    const cableHits = [];
    for (const c of cableRes.results || []) {
      let coords: [number, number][] = [];
      try {
        const parsed = JSON.parse(c.coordinates);
        if (Array.isArray(parsed) && parsed.length >= 2) coords = parsed;
      } catch {
        continue;
      }
      let cMinLat = Infinity, cMaxLat = -Infinity, cMinLng = Infinity, cMaxLng = -Infinity;
      for (const pair of coords) {
        const lng = Number(pair[0]);
        const lat = Number(pair[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        if (lat < cMinLat) cMinLat = lat;
        if (lat > cMaxLat) cMaxLat = lat;
        if (lng < cMinLng) cMinLng = lng;
        if (lng > cMaxLng) cMaxLng = lng;
      }
      if (cMaxLat < boxMinLat || cMinLat > boxMaxLat || cMaxLng < boxMinLng || cMinLng > boxMaxLng) {
        continue;
      }

      const lineXY = coords
        .filter((p) => Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
        .map((p) => proj.toXY({ lat: Number(p[1]), lng: Number(p[0]) }));
      if (lineXY.length < 2) continue;

      const dRes = polylineDistanceToRouteXY(lineXY, routeXY, cumKm);
      if (dRes.distKm <= corridorKm) {
        const focus = proj.toLatLng(dRes.closestXY[0], dRes.closestXY[1]);
        cableHits.push({
          id: c.id,
          name: c.name || c.line_group || "Power / Cable line",
          group: c.line_group || "",
          crossesRoute: dRes.crosses,
          distanceKm: Math.round(dRes.distKm * 100) / 100,
          alongKm: Math.round(dRes.alongKm * 10) / 10,
          closestPoint: {
            lat: Math.round(focus.lat * 1_000_000) / 1_000_000,
            lng: Math.round(focus.lng * 1_000_000) / 1_000_000,
          },
        });
      }
    }
    cableHits.sort((a, b) => Number(b.crossesRoute) - Number(a.crossesRoute) || a.distanceKm - b.distanceKm);
    const totalCablesInCorridor = cableHits.length;
    const cablesCrossingCount = cableHits.filter((c) => c.crossesRoute).length;
    const cables = cableHits.slice(0, 40);

    // 4. Logged Bird Strikes within corridor
    const birdStrikes = [];
    for (const b of birdRes.results || []) {
      const [px, py] = proj.toXY({ lat: b.lat, lng: b.lng });
      const { distKm, alongKm } = distanceToPolylineXY(px, py, routeXY, cumKm);
      if (distKm <= corridorKm) {
        birdStrikes.push({
          id: b.id,
          title: b.title || b.bird_type || "Bird strike report",
          location_name: b.location_name || "",
          lat: b.lat,
          lng: b.lng,
          altitude: b.altitude || "",
          bird_type: b.bird_type || "",
          bird_count: b.bird_count || "",
          description: b.description || "",
          distanceKm: Math.round(distKm * 100) / 100,
          alongKm: Math.round(alongKm * 10) / 10,
          created_by_name: b.created_by_name || null,
          created_at: normalizeIsoTimestamp(b.created_at) || b.created_at,
        });
      }
    }
    birdStrikes.sort((a, b) => a.distanceKm - b.distanceKm);

    const highHazards = hazards.filter((h) => h.overallRisk === "High").length;
    const htCrossings = htLines.filter((h) => h.crossesRoute).length;
    const riskLevel: "high" | "caution" | "clear" =
      highHazards > 0 || htCrossings > 0 || cablesCrossingCount > 0 || birdStrikes.length > 0
        ? "high"
        : hazards.length > 0 || htLines.length > 0 || totalCablesInCorridor > 0
          ? "caution"
          : "clear";

    return jsonResponse({
      success: true,
      hasFleetAccess,
      corridorKm,
      stops,
      routePoints,
      altTracks,
      legs: legSummaries,
      summary: {
        routeSource,
        matchedFlights: totalMatchedFlights,
        totalDistanceKm: Math.round(totalDistanceKm * 10) / 10,
        directDistanceKm: Math.round(directDistanceKm * 10) / 10,
        estimatedMinutes: Math.max(2, Math.round((totalDistanceKm / 195) * 60)), // ~105 kt cruise ref
        avgAltM: avgAlts.length > 0 ? Math.round(avgAlts.reduce((s, v) => s + v, 0) / avgAlts.length) : null,
        maxAltM: maxAlts.length > 0 ? Math.round(Math.max(...maxAlts)) : null,
        riskLevel,
        counts: {
          hazards: hazards.length,
          highHazards,
          htLines: htLines.length,
          htCrossings,
          cables: totalCablesInCorridor,
          cablesCrossing: cablesCrossingCount,
          birdStrikes: birdStrikes.length,
        },
      },
      hazards,
      htLines,
      cables,
      birdStrikes,
    });
  } catch (err) {
    console.error("route-analysis POST error:", err);
    return errorResponse(err instanceof Error ? err.message : "Route analysis failed", 500);
  }
};
