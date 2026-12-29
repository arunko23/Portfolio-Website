import { errorResponse, jsonResponse } from "./_shared/auth";

// Bounding box covering all of Nepal plus wide surrounding airspace
// in India (south/west/east), Tibet/China (north), Bhutan, and Bangladesh.
const BOUNDS = {
  lamin: 23.0,
  lamax: 33.5,
  lomin: 75.5,
  lomax: 93.0,
};

// 3 overlapping 250 NM (~463 km) circles covering Nepal + surrounding border regions.
const QUERY_CIRCLES = [
  { name: "west", lat: 28.0, lon: 79.5, dist: 250 },
  { name: "center", lat: 27.9, lon: 84.3, dist: 250 },
  { name: "east", lat: 27.0, lon: 88.8, dist: 250 },
] as const;

// Approximate Nepal border polygon [lng, lat] for counting aircraft over Nepal.
const NEPAL_POLYGON: ReadonlyArray<readonly [number, number]> = [
  [80.06, 30.18],
  [81.03, 30.42],
  [82.12, 29.88],
  [83.15, 29.40],
  [84.08, 29.32],
  [85.20, 28.60],
  [86.10, 28.20],
  [87.10, 27.95],
  [88.17, 27.82],
  [88.20, 26.78],
  [87.45, 26.36],
  [85.95, 26.64],
  [84.50, 27.08],
  [83.25, 27.45],
  [81.62, 27.92],
  [80.08, 28.85],
];

const CACHE_TTL_SECONDS = 20;
const FETCH_TIMEOUT_MS = 4_000;

interface ReadSbAircraft {
  hex?: string;
  flight?: string;
  r?: string;
  t?: string;
  desc?: string;
  alt_baro?: number | string | null;
  alt_geom?: number | string | null;
  gs?: number | null;
  track?: number | null;
  baro_rate?: number | null;
  geom_rate?: number | null;
  squawk?: string | null;
  category?: string | null;
  lat?: number | null;
  lon?: number | null;
  seen_pos?: number | null;
  seen?: number | null;
  type?: string | null;
}

interface TrafficAircraft {
  hex: string;
  callsign: string;
  registration: string | null;
  typeCode: string | null;
  category: string | null;
  isHelicopter: boolean;
  lat: number;
  lng: number;
  altFt: number | null;
  onGround: boolean;
  speedKt: number | null;
  track: number | null;
  verticalRateFpm: number | null;
  squawk: string | null;
  originCountry: string | null;
  inNepal: boolean;
  seenSec: number | null;
  source: string;
}

function isInNepalPolygon(lat: number, lng: number): boolean {
  let inside = false;
  for (let i = 0, j = NEPAL_POLYGON.length - 1; i < NEPAL_POLYGON.length; j = i++) {
    const xi = NEPAL_POLYGON[i][0];
    const yi = NEPAL_POLYGON[i][1];
    const xj = NEPAL_POLYGON[j][0];
    const yj = NEPAL_POLYGON[j][1];
    const intersect =
      yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function inBounds(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= BOUNDS.lamin &&
    lat <= BOUNDS.lamax &&
    lng >= BOUNDS.lomin &&
    lng <= BOUNDS.lomax
  );
}

async function fetchJsonWithTimeout(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "MapLocate-Nepal-LiveTraffic/1.0",
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function normalizeReadSbItem(item: ReadSbAircraft, source: string): TrafficAircraft | null {
  const hex = typeof item.hex === "string" ? item.hex.trim().toLowerCase() : "";
  if (!hex) return null;

  const lat = Number(item.lat);
  const lng = Number(item.lon);
  if (!inBounds(lat, lng)) return null;

  const onGround =
    item.alt_baro === "ground" ||
    item.alt_geom === "ground" ||
    (typeof item.alt_baro === "number" && item.alt_baro <= 0 && (item.gs ?? 0) < 40);

  let altFt: number | null = null;
  if (typeof item.alt_baro === "number" && Number.isFinite(item.alt_baro)) {
    altFt = Math.round(item.alt_baro);
  } else if (typeof item.alt_geom === "number" && Number.isFinite(item.alt_geom)) {
    altFt = Math.round(item.alt_geom);
  } else if (onGround) {
    altFt = 0;
  }

  const speedKt =
    typeof item.gs === "number" && Number.isFinite(item.gs) ? Math.round(item.gs) : null;
  const track =
    typeof item.track === "number" && Number.isFinite(item.track)
      ? Math.round(((item.track % 360) + 360) % 360)
      : null;
  const rawRate =
    typeof item.baro_rate === "number"
      ? item.baro_rate
      : typeof item.geom_rate === "number"
        ? item.geom_rate
        : null;
  const verticalRateFpm = rawRate != null && Number.isFinite(rawRate) ? Math.round(rawRate) : null;

  const callsign = typeof item.flight === "string" ? item.flight.trim() : "";
  const registration = typeof item.r === "string" && item.r.trim() ? item.r.trim() : null;
  const typeCode = typeof item.t === "string" && item.t.trim() ? item.t.trim() : null;
  const category =
    typeof item.category === "string" && item.category.trim() ? item.category.trim() : null;
  const isHelicopter =
    category === "A7" ||
    (typeCode != null && /^(H\d|AS35|AS50|B06|B407|B412|B429|EC\d\d|H1\d\d|H2\d\d|MI8|MI17|S76|AW1\d\d|R44|R66)/i.test(typeCode));

  const seenSec =
    typeof item.seen_pos === "number" && Number.isFinite(item.seen_pos)
      ? Math.round(item.seen_pos)
      : typeof item.seen === "number" && Number.isFinite(item.seen)
        ? Math.round(item.seen)
        : null;

  return {
    hex,
    callsign: callsign || registration || hex.toUpperCase(),
    registration,
    typeCode,
    category,
    isHelicopter,
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
    altFt,
    onGround,
    speedKt,
    track,
    verticalRateFpm,
    squawk: typeof item.squawk === "string" && item.squawk.trim() ? item.squawk.trim() : null,
    originCountry: null,
    inNepal: isInNepalPolygon(lat, lng),
    seenSec,
    source,
  };
}

function normalizeOpenSkyState(row: unknown[], nowEpochSec: number): TrafficAircraft | null {
  if (!Array.isArray(row) || row.length < 11) return null;
  const hex = typeof row[0] === "string" ? row[0].trim().toLowerCase() : "";
  if (!hex) return null;

  const lng = Number(row[5]);
  const lat = Number(row[6]);
  if (!inBounds(lat, lng)) return null;

  const onGround = Boolean(row[8]);
  const baroAltM = typeof row[7] === "number" && Number.isFinite(row[7]) ? row[7] : null;
  const geoAltM = typeof row[13] === "number" && Number.isFinite(row[13]) ? row[13] : null;
  const altM = baroAltM ?? geoAltM;
  const altFt = onGround ? 0 : altM != null ? Math.round(altM * 3.28084) : null;

  const velMs = typeof row[9] === "number" && Number.isFinite(row[9]) ? row[9] : null;
  const speedKt = velMs != null ? Math.round(velMs * 1.94384) : null;
  const track =
    typeof row[10] === "number" && Number.isFinite(row[10])
      ? Math.round(((row[10] % 360) + 360) % 360)
      : null;
  const vrMs = typeof row[11] === "number" && Number.isFinite(row[11]) ? row[11] : null;
  const verticalRateFpm = vrMs != null ? Math.round(vrMs * 196.85) : null;

  const callsign = typeof row[1] === "string" ? row[1].trim() : "";
  const originCountry = typeof row[2] === "string" && row[2].trim() ? row[2].trim() : null;
  const lastPosSec = typeof row[3] === "number" && Number.isFinite(row[3]) ? row[3] : null;
  const seenSec = lastPosSec != null ? Math.max(0, Math.round(nowEpochSec - lastPosSec)) : null;
  const squawk = typeof row[14] === "string" && row[14].trim() ? row[14].trim() : null;

  return {
    hex,
    callsign: callsign || hex.toUpperCase(),
    registration: null,
    typeCode: null,
    category: null,
    isHelicopter: false,
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
    altFt,
    onGround,
    speedKt,
    track,
    verticalRateFpm,
    squawk,
    originCountry,
    inNepal: isInNepalPolygon(lat, lng),
    seenSec,
    source: "opensky",
  };
}

function mergeAircraft(map: Map<string, TrafficAircraft>, ac: TrafficAircraft) {
  const existing = map.get(ac.hex);
  if (!existing) {
    map.set(ac.hex, ac);
    return;
  }

  // Prefer the fresher position; keep richer metadata (type, registration, country, squawk).
  const existingSeen = existing.seenSec ?? 9999;
  const incomingSeen = ac.seenSec ?? 9999;
  const primary = incomingSeen < existingSeen ? ac : existing;
  const secondary = primary === ac ? existing : ac;

  const mergedSources = new Set(
    `${existing.source},${ac.source}`.split(",").map((s) => s.trim()).filter(Boolean)
  );

  map.set(ac.hex, {
    hex: primary.hex,
    callsign:
      primary.callsign && primary.callsign !== primary.hex.toUpperCase()
        ? primary.callsign
        : secondary.callsign,
    registration: primary.registration || secondary.registration,
    typeCode: primary.typeCode || secondary.typeCode,
    category: primary.category || secondary.category,
    isHelicopter: primary.isHelicopter || secondary.isHelicopter,
    lat: primary.lat,
    lng: primary.lng,
    altFt: primary.altFt ?? secondary.altFt,
    onGround: primary.altFt != null ? primary.onGround : secondary.onGround,
    speedKt: primary.speedKt ?? secondary.speedKt,
    track: primary.track ?? secondary.track,
    verticalRateFpm: primary.verticalRateFpm ?? secondary.verticalRateFpm,
    squawk: primary.squawk || secondary.squawk,
    originCountry: primary.originCountry || secondary.originCountry,
    inNepal: primary.inNepal,
    seenSec: Math.min(existingSeen, incomingSeen) < 9999 ? Math.min(existingSeen, incomingSeen) : null,
    source: Array.from(mergedSources).join("+"),
  });
}

async function fetchAdsbLol(): Promise<{ ok: boolean; items: TrafficAircraft[]; error?: string }> {
  const settled = await Promise.allSettled(
    QUERY_CIRCLES.map((c) =>
      fetchJsonWithTimeout(`https://api.adsb.lol/v2/point/${c.lat}/${c.lon}/${c.dist}`)
    )
  );
  let ok = false;
  let firstErr: string | undefined;
  const items: TrafficAircraft[] = [];
  for (const res of settled) {
    if (res.status !== "fulfilled") {
      if (!firstErr) firstErr = res.reason instanceof Error ? res.reason.message : String(res.reason);
      continue;
    }
    ok = true;
    const payload = res.value as { ac?: ReadSbAircraft[] };
    if (Array.isArray(payload?.ac)) {
      for (const ac of payload.ac) {
        const norm = normalizeReadSbItem(ac, "adsb.lol");
        if (norm) items.push(norm);
      }
    }
  }
  return { ok, items, error: ok ? undefined : firstErr };
}

async function fetchAdsbFiCircle(lat: number, lon: number, dist: number): Promise<{ ok: boolean; items: TrafficAircraft[]; error?: string }> {
  try {
    const payload = (await fetchJsonWithTimeout(
      `https://opendata.adsb.fi/api/v3/lat/${lat}/lon/${lon}/dist/${dist}`
    )) as { ac?: ReadSbAircraft[] };
    const items: TrafficAircraft[] = [];
    if (Array.isArray(payload?.ac)) {
      for (const ac of payload.ac) {
        const norm = normalizeReadSbItem(ac, "adsb.fi");
        if (norm) items.push(norm);
      }
    }
    return { ok: true, items };
  } catch (err) {
    return { ok: false, items: [], error: err instanceof Error ? err.message : String(err) };
  }
}

async function fetchOpenSky(): Promise<{ ok: boolean; items: TrafficAircraft[]; error?: string }> {
  const url = `https://opensky-network.org/api/states/all?lamin=${BOUNDS.lamin}&lomin=${BOUNDS.lomin}&lamax=${BOUNDS.lamax}&lomax=${BOUNDS.lomax}`;
  try {
    const payload = (await fetchJsonWithTimeout(url)) as {
      time?: number;
      states?: unknown[][];
    };
    const nowEpochSec =
      typeof payload?.time === "number" ? payload.time : Math.floor(Date.now() / 1000);
    const items: TrafficAircraft[] = [];
    if (Array.isArray(payload?.states)) {
      for (const row of payload.states) {
        const norm = normalizeOpenSkyState(row, nowEpochSec);
        if (norm) items.push(norm);
      }
    }
    return { ok: true, items };
  } catch (err) {
    return { ok: false, items: [], error: err instanceof Error ? err.message : String(err) };
  }
}

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;

  try {
    const url = new URL(request.url);
    const forceRefresh = url.searchParams.get("refresh") === "1";

    // Edge cache for 20s to keep live updates crisp while avoiding upstream rate limits.
    const cacheUrl = new URL(request.url);
    cacheUrl.search = "?v=2";
    const cacheKey = new Request(cacheUrl.toString(), { method: "GET" });
    const cache = (caches as unknown as { default?: Cache }).default;

    const cached = cache ? await cache.match(cacheKey) : undefined;
    if (!forceRefresh && cached) {
      return cached;
    }

    // Keep total simultaneous outbound requests at 5 (below Cloudflare Workers' 6-connection limit)
    // so slow upstreams cannot stall the worker into a 502 Bad Gateway.
    const [lolRes, fiCenterRes, openSkyRes] = await Promise.all([
      fetchAdsbLol(),
      fetchAdsbFiCircle(27.9, 84.3, 250),
      fetchOpenSky(),
    ]);

    const merged = new Map<string, TrafficAircraft>();
    const activeSources: string[] = [];
    const feedErrors: Record<string, string> = {};

    if (lolRes.ok) {
      activeSources.push("adsb.lol");
      for (const ac of lolRes.items) mergeAircraft(merged, ac);
    } else if (lolRes.error) {
      feedErrors["adsb.lol"] = lolRes.error;
    }

    if (fiCenterRes.ok) {
      activeSources.push("adsb.fi");
      for (const ac of fiCenterRes.items) mergeAircraft(merged, ac);
    } else if (fiCenterRes.error) {
      feedErrors["adsb.fi"] = fiCenterRes.error;
    }

    if (openSkyRes.ok) {
      activeSources.push("opensky");
      for (const ac of openSkyRes.items) mergeAircraft(merged, ac);
    } else if (openSkyRes.error) {
      feedErrors["opensky"] = openSkyRes.error;
    }

    // If adsb.lol failed entirely, widen adsb.fi fallback to west + east (only 2 quick calls).
    if (!lolRes.ok) {
      const [fiWest, fiEast] = await Promise.all([
        fetchAdsbFiCircle(28.0, 79.5, 250),
        fetchAdsbFiCircle(27.0, 88.8, 250),
      ]);
      for (const r of [fiWest, fiEast]) {
        if (r.ok) {
          if (!activeSources.includes("adsb.fi")) activeSources.push("adsb.fi");
          for (const ac of r.items) mergeAircraft(merged, ac);
        }
      }
    }

    // Serve stale cached payload instead of 502 if all live feeds briefly blip.
    if (activeSources.length === 0) {
      if (cached) return cached;
      return errorResponse(
        "Live ADS-B aircraft feeds are temporarily unavailable. Please try again in a moment.",
        502,
        { feedErrors }
      );
    }

    const aircraft = Array.from(merged.values()).sort((a, b) => {
      if (a.inNepal !== b.inNepal) return a.inNepal ? -1 : 1;
      if (a.onGround !== b.onGround) return a.onGround ? 1 : -1;
      return (b.altFt ?? 0) - (a.altFt ?? 0);
    });

    const nepalCount = aircraft.reduce((acc, ac) => acc + (ac.inNepal ? 1 : 0), 0);
    const airborneCount = aircraft.reduce((acc, ac) => acc + (!ac.onGround ? 1 : 0), 0);

    const response = jsonResponse(
      {
        updatedAt: new Date().toISOString(),
        bounds: BOUNDS,
        sources: activeSources,
        feedErrors: Object.keys(feedErrors).length ? feedErrors : undefined,
        totalCount: aircraft.length,
        nepalCount,
        surroundingCount: aircraft.length - nepalCount,
        airborneCount,
        aircraft,
      },
      200,
      {
        "Cache-Control": `public, max-age=${CACHE_TTL_SECONDS}, s-maxage=${CACHE_TTL_SECONDS}`,
      }
    );

    if (cache) {
      context.waitUntil(cache.put(cacheKey, response.clone()));
    }

    return response;
  } catch (error) {
    console.error("Failed to fetch live ADS-B traffic:", error);
    return errorResponse("Failed to fetch live aircraft traffic", 500);
  }
};
