import {
  AuthEnv,
  errorResponse,
  getSessionUser,
  isDeveloperAuthorized,
  jsonResponse,
} from "./_shared/auth";
import { ensureAppTables } from "./_shared/db";
import {
  classifyAircraftRegistration,
  classifyRptEvent,
  ensureV2TrackTables,
  getNptDayUtcBounds,
  getTodayNptDate,
  inspectV2TrackApiSchema,
  loadPilotOverrides,
  pilotOverrideKey,
  pollAndSyncV2Track,
  PositionRow,
  shiftNptDate,
} from "./_shared/v2track";

interface Env extends AuthEnv {
  DB: D1Database;
  V2TRACK_USER?: string;
  V2TRACK_PW?: string;
}

const MAX_RANGE_DAYS = 31;
const MAX_POINTS = 30000;
const M_TO_FT = 3.28084;
const MS_TO_KT = 1.943844;
const KMH_TO_KT = 0.539957;
const NPT_OFFSET_MS = (5 * 60 + 45) * 60 * 1000;

function haversineNm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R_NM = 3440.065;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.sqrt(Math.min(1, a)));
}

function detectSpeedMultiplier(rows: PositionRow[]): {
  factor: number;
  unitLabel: "m/s→kt" | "kt" | "km/h→kt";
  medianRatio: number | null;
} {
  const ratios: number[] = [];
  const prevByEsn = new Map<string, { ms: number; lat: number; lng: number; tripId: number }>();
  for (const r of rows) {
    const ms = Date.parse(r.pos_time);
    const spd = r.spd !== null && r.spd !== undefined ? Number(r.spd) : NaN;
    const prev = prevByEsn.get(r.esn);
    if (
      prev &&
      prev.tripId === r.v2_trip_id &&
      Number.isFinite(ms) &&
      Number.isFinite(spd) &&
      spd >= 12
    ) {
      const dtSec = (ms - prev.ms) / 1000;
      if (dtSec >= 10 && dtSec <= 180) {
        const nm = haversineNm(prev.lat, prev.lng, r.lat, r.lng);
        const gpsKt = nm / (dtSec / 3600);
        if (gpsKt >= 15 && gpsKt <= 200) {
          ratios.push(gpsKt / spd);
        }
      }
    }
    if (Number.isFinite(ms)) {
      prevByEsn.set(r.esn, { ms, lat: r.lat, lng: r.lng, tripId: r.v2_trip_id });
    }
  }
  if (ratios.length < 5) {
    // V2Track AFFJSON typically returns m/s on metric-configured feeds; fallback to comparing later when enough points exist
    return { factor: 1, unitLabel: "kt", medianRatio: null };
  }
  ratios.sort((a, b) => a - b);
  const median = ratios[Math.floor(ratios.length / 2)];
  if (median >= 1.55 && median <= 2.4) {
    return { factor: MS_TO_KT, unitLabel: "m/s→kt", medianRatio: Number(median.toFixed(3)) };
  }
  if (median >= 0.42 && median <= 0.68) {
    return { factor: KMH_TO_KT, unitLabel: "km/h→kt", medianRatio: Number(median.toFixed(3)) };
  }
  return { factor: 1, unitLabel: "kt", medianRatio: Number(median.toFixed(3)) };
}

function isValidDateStr(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  try {
    getNptDayUtcBounds(s);
    return true;
  } catch {
    return false;
  }
}

function normalizePilotName(raw: string | null | undefined): string | null {
  const s = String(raw || "").replace(/\s+/g, " ").trim();
  if (!s) return null;
  const low = s.toLowerCase();
  if (low === "-" || low === "unknown" || low === "n/a") return null;
  return s;
}

function formatNptFull(ms: number): { dateNpt: string; timeNpt: string; display: string } {
  const d = new Date(ms + NPT_OFFSET_MS);
  const y = d.getUTCFullYear();
  const monNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const mIdx = d.getUTCMonth();
  const day = d.getUTCDate();
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  const ss = String(d.getUTCSeconds()).padStart(2, "0");
  const dateNpt = `${y}-${String(mIdx + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const timeNpt = `${hh}:${mm}:${ss}`;
  return {
    dateNpt,
    timeNpt,
    display: `${String(day).padStart(2, "0")} ${monNames[mIdx]} ${y}, ${timeNpt}`,
  };
}

function mapEventLabel(rpt: string | null, code: number | null, spd: number | null): string {
  const kind = classifyRptEvent(rpt, code);
  if (kind === "takeoff") return "Take Off";
  if (kind === "landing") return "Stopped Moving";
  if (kind === "engine_start") return "Engine Start";
  if (kind === "engine_stop") return "Stopped Moving";
  if (rpt && rpt.trim()) return rpt.trim();
  if (spd !== null) {
    if (spd === 0) return "Stationary";
    if (spd < 20) return "Moving";
    if (spd < 65 && code === 4) return "Approach < 65kts";
    return "Cruising";
  }
  return "Periodic";
}

function formatPositionText(row: PositionRow): string {
  const near = String(row.v2_near_name || "").trim();
  if (!near) return `${row.lat.toFixed(4)}, ${row.lng.toFixed(4)}`;
  const distRaw = String(row.v2_near_distance || "").trim();
  const bearing = String(row.v2_near_bearing || "").trim();
  const distNum = Number(distRaw.replace(/[^0-9.]/g, ""));
  if (distRaw && Number.isFinite(distNum) && distNum >= 0.8 && bearing) {
    return `${distRaw.includes("nm") ? distRaw : `${distRaw} nm`} ${bearing} of ${near}`;
  }
  return near;
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  try {
    await ensureAppTables(env.DB);
    await ensureV2TrackTables(env.DB);

    const devOk = isDeveloperAuthorized(request, env);
    if (!devOk) {
      const authUser = await getSessionUser(request, env);
      if (!authUser) {
        return jsonResponse(
          {
            success: false,
            authRequired: true,
            error: "Sign in to view live V2Track pilot telemetry",
          },
          401
        );
      }
      if (authUser.role !== "authorizer" && authUser.fleet_access !== 1) {
        return jsonResponse(
          {
            success: false,
            accessDenied: true,
            fleetRequested: authUser.fleet_requested === 1,
            error: "Live V2Track telemetry requires Fleet access approval",
          },
          403
        );
      }
    }

    const url = new URL(request.url);
    const todayNpt = getTodayNptDate();
    const defaultStart = shiftNptDate(todayNpt, -6);

    const startDate = url.searchParams.get("start")?.trim() || defaultStart;
    const endDate = url.searchParams.get("end")?.trim() || todayNpt;
    const aircraftFilter = url.searchParams.get("aircraft")?.trim().toUpperCase() || "";
    const pilotFilter = url.searchParams.get("pilot")?.trim() || "";
    const forcePoll = url.searchParams.get("force") === "1";
    const wantInspect = url.searchParams.get("inspect") === "1";

    if (!isValidDateStr(startDate) || !isValidDateStr(endDate)) {
      return errorResponse("Invalid date format (expected YYYY-MM-DD)", 400);
    }
    if (startDate > endDate) {
      return errorResponse("Start date must be on or before end date", 400);
    }

    const startBounds = getNptDayUtcBounds(startDate);
    const endBounds = getNptDayUtcBounds(endDate);
    const daySpan = Math.round((endBounds.startMs - startBounds.startMs) / 86_400_000) + 1;
    if (daySpan > MAX_RANGE_DAYS) {
      return errorResponse(`Date range cannot exceed ${MAX_RANGE_DAYS} days`, 400);
    }

    const user = env.V2TRACK_USER?.trim();
    const pw = env.V2TRACK_PW?.trim();
    const configured = Boolean(user && pw);

    let polledNow = false;
    let syncedCount = 0;
    let pollError: string | null = null;
    if (configured && user && pw) {
      try {
        const res = await pollAndSyncV2Track(env.DB, user, pw, {
          force: forcePoll,
          maxPagesPerServer: forcePoll ? 5 : 2,
        });
        polledNow = res.polledNow;
        syncedCount = res.fetchedCount;
      } catch (err) {
        pollError = err instanceof Error ? err.message : String(err);
      }
    }

    let apiSchema: Awaited<ReturnType<typeof inspectV2TrackApiSchema>> | null = null;
    if (wantInspect && configured && user && pw) {
      apiSchema = await inspectV2TrackApiSchema(user, pw, 48);
    }

    const { results: rawRows } = await env.DB.prepare(
      `SELECT esn, unit_id, v2_trip_id, v2_sequence, pos_time, data_ctr_time,
              lat, lng, alt, spd, cog, rpt, src, fix,
              v2_event_code, v2_tx_method, v2_near_name, v2_near_distance,
              v2_near_bearing, v2_dist_travelled, v2_pilot_name,
              roc, accel_x, accel_y, accel_z, gyro_x, gyro_y, gyro_z,
              pitch, roll, yaw, extra_json
       FROM v2track_positions
       WHERE pos_time >= ? AND pos_time < ?
         AND upper(unit_id) NOT LIKE '%HB%'
         AND upper(unit_id) NOT LIKE '%HEARTBEAT%'
       ORDER BY esn ASC, pos_time ASC, v2_sequence ASC
       LIMIT ?`
    )
      .bind(startBounds.startIso, endBounds.endIso, MAX_POINTS)
      .all<PositionRow>();

    const allDbRows = rawRows || [];
    const pilotOverrides = await loadPilotOverrides(env.DB);

    // Resolve pilot name strictly within the same (esn, nptDate) — exact match to /fleet computeDailyFlightSummary:
    //   1. v2_pilot_name on the exact row
    //   2. same (esn, tripId, nptDate) from tripPilotMap
    //   3. chronological forward-fill ONLY within the same (esn, nptDate) (e.g. pilot logged in at engine start that morning)
    // NEVER bleeds across different days or different aircraft!
    const tripPilotMap = new Map<string, string>();
    const allPilots = new Set<string>();
    const allAircraft = new Set<string>();
    const extraKeysSet = new Set<string>();

    const fleetRows: PositionRow[] = [];
    for (const r of allDbRows) {
      const reg = classifyAircraftRegistration(r.unit_id);
      if (!reg) continue; // Focus on fleet helicopters (9N-AMT, 9N-AML, 9N-AJJ)
      allAircraft.add(reg);
      if (aircraftFilter && aircraftFilter !== "ALL" && reg !== aircraftFilter) {
        continue;
      }
      fleetRows.push(r);
      const overridePn =
        r.v2_trip_id > 0
          ? pilotOverrides.get(pilotOverrideKey(r.esn, r.v2_trip_id)) || null
          : null;
      const pn = overridePn || normalizePilotName(r.v2_pilot_name);
      const ms = Date.parse(r.pos_time);
      const dateNpt = Number.isFinite(ms) ? formatNptFull(ms).dateNpt : "";
      if (pn) {
        allPilots.add(pn);
        if (r.v2_trip_id && dateNpt) {
          tripPilotMap.set(`${r.esn}|${r.v2_trip_id}|${dateNpt}`, pn);
        }
      }
      if (r.extra_json) {
        try {
          const parsed = JSON.parse(r.extra_json);
          if (parsed && typeof parsed === "object") {
            for (const k of Object.keys(parsed)) extraKeysSet.add(k);
          }
        } catch {
          // ignore
        }
      }
    }

    // Cross-check V2Track API speed units against actual GPS distance / time
    const spdUnit = detectSpeedMultiplier(fleetRows);

    // Group & compute ROC when API didn't provide it
    const prevByEsn = new Map<string, { ms: number; altFt: number | null; tripId: number }>();
    const lastPilotByEsnDay = new Map<string, string>();
    let imuPointCount = 0;
    let apiRocCount = 0;
    let computedRocCount = 0;
    let unassignedCount = 0;
    const outputRows = [];

    for (const r of fleetRows) {
      const reg = classifyAircraftRegistration(r.unit_id);
      if (!reg) continue;

      const ms = Date.parse(r.pos_time);
      if (!Number.isFinite(ms)) continue;
      const npt = formatNptFull(ms);
      const rowPilot = normalizePilotName(r.v2_pilot_name);
      const overridePn =
        r.v2_trip_id > 0
          ? pilotOverrides.get(pilotOverrideKey(r.esn, r.v2_trip_id)) || null
          : null;
      const effectiveRowPilot = overridePn || rowPilot;
      const dayKey = `${r.esn}|${npt.dateNpt}`;
      if (effectiveRowPilot) {
        lastPilotByEsnDay.set(dayKey, effectiveRowPilot);
      }
      const tripKey = `${r.esn}|${r.v2_trip_id}|${npt.dateNpt}`;
      const pilot =
        effectiveRowPilot ||
        (r.v2_trip_id ? tripPilotMap.get(tripKey) : null) ||
        lastPilotByEsnDay.get(dayKey) ||
        "Unassigned";

      if (pilot === "Unassigned") unassignedCount++;

      if (pilotFilter && pilotFilter.toLowerCase() !== "all" && pilot.toLowerCase() !== pilotFilter.toLowerCase()) {
        continue;
      }

      const altFt = r.alt !== null && r.alt !== undefined && Number.isFinite(Number(r.alt))
        ? Math.round(Number(r.alt) * M_TO_FT)
        : null;
      const spdRaw = r.spd !== null && r.spd !== undefined && Number.isFinite(Number(r.spd))
        ? Number(r.spd)
        : null;
      const spdKt = spdRaw !== null ? Math.round(spdRaw * spdUnit.factor) : null;
      const trk = r.cog !== null && r.cog !== undefined && Number.isFinite(Number(r.cog))
        ? Number(r.cog)
        : null;

      let roc: number | null =
        r.roc !== null && r.roc !== undefined && Number.isFinite(Number(r.roc))
          ? Number(r.roc)
          : null;
      let rocSource: "api" | "computed" | "none" = roc !== null ? "api" : "none";
      if (roc !== null) {
        apiRocCount++;
      } else {
        const prev = prevByEsn.get(r.esn);
        if (prev && prev.tripId === r.v2_trip_id && altFt !== null && prev.altFt !== null) {
          const dtSec = (ms - prev.ms) / 1000;
          if (dtSec >= 5 && dtSec <= 180) {
            roc = Math.round(((altFt - prev.altFt) / dtSec) * 60);
            rocSource = "computed";
            computedRocCount++;
          }
        }
      }
      prevByEsn.set(r.esn, { ms, altFt, tripId: r.v2_trip_id });

      const hasImu = [
        r.accel_x, r.accel_y, r.accel_z,
        r.gyro_x, r.gyro_y, r.gyro_z,
        r.pitch, r.roll, r.yaw,
      ].some((v) => v !== null && v !== undefined && Number.isFinite(Number(v)));
      if (hasImu) imuPointCount++;

      outputRows.push({
        esn: r.esn,
        aircraft: reg,
        unitId: r.unit_id,
        tripId: r.v2_trip_id,
        seq: r.v2_sequence,
        pilot,
        posTime: r.pos_time,
        tsMs: ms,
        dateNpt: npt.dateNpt,
        timeNpt: npt.timeNpt,
        timeDisplay: npt.display,
        event: mapEventLabel(r.rpt, r.v2_event_code, spdKt),
        eventCode: r.v2_event_code,
        rpt: r.rpt,
        alt: altFt,
        altM: r.alt,
        trk,
        roc,
        rocSource,
        spd: spdKt,
        spdRaw,
        position: formatPositionText(r),
        nearName: r.v2_near_name,
        lat: r.lat,
        lng: r.lng,
        distRaw: r.v2_dist_travelled,
        method: r.v2_tx_method || r.src || "V2Track",
        accelX: r.accel_x ?? null,
        accelY: r.accel_y ?? null,
        accelZ: r.accel_z ?? null,
        gyroX: r.gyro_x ?? null,
        gyroY: r.gyro_y ?? null,
        gyroZ: r.gyro_z ?? null,
        pitch: r.pitch ?? null,
        roll: r.roll ?? null,
        yaw: r.yaw ?? null,
      });
    }

    return jsonResponse({
      success: true,
      configured,
      polledNow,
      syncedCount,
      pollError,
      todayNpt,
      startDate,
      endDate,
      truncated: allDbRows.length >= MAX_POINTS,
      totalPoints: outputRows.length,
      hasImuData: imuPointCount > 0,
      imuPointCount,
      apiRocCount,
      computedRocCount,
      unassignedCount,
      spdUnitDetected: spdUnit.unitLabel,
      spdGpsRatio: spdUnit.medianRatio,
      extraKeysObserved: Array.from(extraKeysSet).sort(),
      pilots: Array.from(allPilots).sort((a, b) => a.localeCompare(b)),
      aircraftList: Array.from(allAircraft).sort(),
      rows: outputRows,
      apiSchema,
    });
  } catch (err) {
    console.error("pilot-telemetry GET error:", err);
    const msg = err instanceof Error ? err.message : "Failed to load pilot telemetry";
    return errorResponse(msg, 500);
  }
};
