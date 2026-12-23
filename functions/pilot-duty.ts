import {
  AuthEnv,
  errorResponse,
  getSessionUser,
  isDeveloperAuthorized,
  jsonResponse,
} from "./_shared/auth";
import { ensureAppTables } from "./_shared/db";
import { loadMonthArchiveFromDrive } from "./_shared/drive";
import {
  classifyAircraftRegistration,
  DailyFlightReportData,
  ensureV2TrackTables,
  enumerateNptDates,
  FlightLegSummary,
  formatDurationParts,
  getNptDayUtcBounds,
  getTodayNptDate,
  loadFlightSummaryForRange,
  RangeFlightReportData,
  shiftNptDate,
} from "./_shared/v2track";

interface PilotDutyEnv extends AuthEnv {
  DB: D1Database;
  CRON_SECRET?: string;
}

interface ViberScheduleRow {
  id: number;
  flight_date: string;
  aircraft: string;
  pilot_name: string;
  from_location: string;
  to_location: string;
  route_stops_json?: string | null;
  flight_time: string | null;
  notes: string | null;
}

interface FlownLegCompact {
  aircraft: string;
  takeoffNpt: string;
  landingNpt: string;
  durationText: string;
  decimalHours: string;
  tripId: number;
}

interface ScheduledSectorCompact {
  id: number;
  aircraft: string;
  fromLocation: string;
  toLocation: string;
  routeLabel: string;
  flightTime: string | null;
  notes: string | null;
}

interface DayPilotActivity {
  flownMs: number;
  flownLegs: FlownLegCompact[];
  hasFlownSignal: boolean;
  scheduledSectors: ScheduledSectorCompact[];
  aircraftSet: Set<string>;
  source: "telemetry" | "google_drive" | "cached_summary" | "scheduled" | "mixed" | "none";
}

interface PilotStreakSegment {
  length: number;
  startDate: string;
  endDate: string;
  hitLookbackCap: boolean;
  sources: Array<"flown" | "scheduled">;
}

const CONSECUTIVE_DUTY_ALERT_DAYS = 6;
const LOOKBACK_DAYS = 14;
const MAX_RANGE_DAYS = 62;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

let viberTableReady = false;

async function ensureViberScheduleTable(db: D1Database): Promise<void> {
  if (viberTableReady) return;
  await db.batch([
    db.prepare(`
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
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_viber_sched_date
      ON viber_flight_schedules (flight_date DESC, id ASC)
    `),
  ]);
  try {
    await db
      .prepare("ALTER TABLE viber_flight_schedules ADD COLUMN route_stops_json TEXT")
      .run();
  } catch {
    // Column already exists
  }
  viberTableReady = true;
}

function buildScheduledRouteLabel(row: ViberScheduleRow): string {
  if (row.route_stops_json) {
    try {
      const parsed = JSON.parse(row.route_stops_json);
      if (Array.isArray(parsed)) {
        const names = parsed
          .map((s) => (s && typeof s === "object" ? String((s as { name?: unknown }).name ?? "").trim() : ""))
          .filter(Boolean);
        if (names.length >= 2) return names.join(" → ");
      }
    } catch {
      // Fallback below
    }
  }
  return `${row.from_location} → ${row.to_location}`;
}

function constantTimeStrEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function authorizeActor(
  request: Request,
  env: PilotDutyEnv
): Promise<{ allowed: boolean; status: number; error?: string }> {
  await ensureAppTables(env.DB);
  await ensureV2TrackTables(env.DB);
  await ensureViberScheduleTable(env.DB);

  if (isDeveloperAuthorized(request, env)) {
    return { allowed: true, status: 200 };
  }

  const cronKey = env.CRON_SECRET?.trim();
  const providedCron = request.headers.get("X-Cron-Key")?.trim() || "";
  if (cronKey && providedCron && constantTimeStrEqual(providedCron, cronKey)) {
    return { allowed: true, status: 200 };
  }

  const actor = await getSessionUser(request, env);
  if (!actor) {
    return {
      allowed: false,
      status: 401,
      error: "Sign in as Fleet Approver or provide Developer Key",
    };
  }
  if (actor.role !== "authorizer") {
    return {
      allowed: false,
      status: 403,
      error: "Only the Fleet Approver or Developer can access pilot duty reports",
    };
  }
  return { allowed: true, status: 200 };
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

function normalizePilotDisplay(raw: string | null | undefined): string | null {
  const cleaned = String(raw || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  const low = cleaned.toLowerCase();
  if (low === "-" || low === "unknown" || low === "unassigned" || low === "n/a") {
    return null;
  }
  return cleaned;
}

function normalizePilotKey(name: string): string {
  return name.replace(/\s+/g, " ").trim().toLowerCase();
}

function getWeekdayShort(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return WEEKDAYS[dow] || "";
}

function getCurrentWeekRangeNpt(todayNpt: string): { start: string; end: string } {
  const [y, m, d] = todayNpt.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const start = shiftNptDate(todayNpt, -dow); // Sunday
  const end = shiftNptDate(start, 6); // Saturday
  return { start, end };
}

function createEmptyActivity(): DayPilotActivity {
  return {
    flownMs: 0,
    flownLegs: [],
    hasFlownSignal: false,
    scheduledSectors: [],
    aircraftSet: new Set<string>(),
    source: "none",
  };
}

function resolveActivitySource(
  activity: DayPilotActivity,
  dayFlownSource: "telemetry" | "google_drive" | "cached_summary"
): DayPilotActivity["source"] {
  const hasFlown = activity.hasFlownSignal || activity.flownLegs.length > 0;
  const hasSched = activity.scheduledSectors.length > 0;
  if (hasFlown && hasSched) return "mixed";
  if (hasFlown) return dayFlownSource;
  if (hasSched) return "scheduled";
  return "none";
}

function extractStreakEndingAt(
  workedDates: Set<string>,
  targetDate: string,
  analysisStart: string
): { streakDays: number; startDate: string | null; hitLookbackCap: boolean } {
  if (!workedDates.has(targetDate)) {
    return { streakDays: 0, startDate: null, hitLookbackCap: false };
  }
  let count = 0;
  let cur = targetDate;
  while (workedDates.has(cur)) {
    count += 1;
    if (cur <= analysisStart) {
      return { streakDays: count, startDate: cur, hitLookbackCap: true };
    }
    cur = shiftNptDate(cur, -1);
  }
  return {
    streakDays: count,
    startDate: shiftNptDate(cur, 1),
    hitLookbackCap: false,
  };
}

function getContiguousStreakSegments(
  allAnalysisDates: string[],
  workedDates: Set<string>,
  flownDates: Set<string>,
  scheduledDates: Set<string>,
  analysisStart: string
): PilotStreakSegment[] {
  const segments: PilotStreakSegment[] = [];
  let runStart: string | null = null;
  let runEnd: string | null = null;
  let runLen = 0;
  let hasFlown = false;
  let hasSched = false;

  const flush = () => {
    if (!runStart || !runEnd || runLen === 0) return;
    const sources: Array<"flown" | "scheduled"> = [];
    if (hasFlown) sources.push("flown");
    if (hasSched) sources.push("scheduled");
    segments.push({
      length: runLen,
      startDate: runStart,
      endDate: runEnd,
      hitLookbackCap: runStart === analysisStart,
      sources,
    });
    runStart = null;
    runEnd = null;
    runLen = 0;
    hasFlown = false;
    hasSched = false;
  };

  for (const d of allAnalysisDates) {
    if (workedDates.has(d)) {
      if (!runStart) runStart = d;
      runEnd = d;
      runLen += 1;
      if (flownDates.has(d)) hasFlown = true;
      if (scheduledDates.has(d)) hasSched = true;
    } else {
      flush();
    }
  }
  flush();
  return segments;
}

function buildPilotAlertMessage(
  pilot: string,
  streakDays: number,
  startDate: string,
  endDate: string,
  hitLookbackCap: boolean,
  sources: Array<"flown" | "scheduled">,
  todayNpt: string
): string {
  const daysText = hitLookbackCap ? `${streakDays}+` : String(streakDays);
  const includesFuture = endDate > todayNpt;
  const onlyScheduled = sources.length === 1 && sources[0] === "scheduled";
  if (onlyScheduled) {
    return `${pilot} is scheduled for ${daysText} consecutive days straight (${startDate} to ${endDate}).`;
  }
  if (includesFuture && sources.includes("scheduled")) {
    return `${pilot} will work ${daysText} consecutive days straight including scheduled duty (${startDate} to ${endDate}).`;
  }
  return `${pilot} has worked ${daysText} consecutive days straight (${startDate} to ${endDate}).`;
}

export const onRequestGet: PagesFunction<PilotDutyEnv> = async (context) => {
  const { request, env } = context;

  try {
    const authz = await authorizeActor(request, env);
    if (!authz.allowed) {
      return errorResponse(authz.error || "Unauthorized", authz.status);
    }

    const url = new URL(request.url);
    const todayNpt = getTodayNptDate();
    const tomorrowNpt = shiftNptDate(todayNpt, 1);
    const currentWeek = getCurrentWeekRangeNpt(todayNpt);

    const singleDate = url.searchParams.get("date")?.trim() || "";
    const startDate = url.searchParams.get("start")?.trim() || singleDate || todayNpt;
    const endDate = url.searchParams.get("end")?.trim() || singleDate || startDate;
    const rawPilotParam = url.searchParams.get("pilot")?.trim() || "";
    const selectedPilotClean =
      rawPilotParam && rawPilotParam.toLowerCase() !== "all" ? rawPilotParam : "";
    const selectedPilotKey = selectedPilotClean ? normalizePilotKey(selectedPilotClean) : "";

    if (!isValidDateStr(startDate) || !isValidDateStr(endDate)) {
      return errorResponse("Invalid date format (expected YYYY-MM-DD)", 400);
    }
    if (startDate > endDate) {
      return errorResponse("Start date must be on or before end date", 400);
    }

    const rangeDates = enumerateNptDates(startDate, endDate, MAX_RANGE_DAYS);
    const analysisStart = shiftNptDate(startDate, -LOOKBACK_DAYS);
    const analysisEnd = endDate;
    const allAnalysisDates = enumerateNptDates(analysisStart, analysisEnd, MAX_RANGE_DAYS + LOOKBACK_DAYS + 2);
    const lookbackEnd = shiftNptDate(startDate, -1);

    // Canonical pilot display names keyed by lowercase normalized name
    const pilotNames = new Map<string, string>();
    const registerPilot = (raw: string | null | undefined): string | null => {
      const cleaned = normalizePilotDisplay(raw);
      if (!cleaned) return null;
      const key = normalizePilotKey(cleaned);
      if (!pilotNames.has(key)) {
        pilotNames.set(key, cleaned);
      }
      return key;
    };

    // Map<date, Map<pilotKey, DayPilotActivity>>
    const activityByDate = new Map<string, Map<string, DayPilotActivity>>();
    const dayFlownSource = new Map<string, "telemetry" | "google_drive" | "cached_summary">();
    const getActivity = (d: string, pilotKey: string): DayPilotActivity => {
      let dayMap = activityByDate.get(d);
      if (!dayMap) {
        dayMap = new Map();
        activityByDate.set(d, dayMap);
      }
      let act = dayMap.get(pilotKey);
      if (!act) {
        act = createEmptyActivity();
        dayMap.set(pilotKey, act);
      }
      return act;
    };

    // Seed pilot list from latest aircraft snapshots (tiny table, ~1 row per ESN)
    try {
      const { results: latestRows } = await env.DB.prepare(
        "SELECT v2_pilot_name, last_pilot_name FROM v2track_latest"
      ).all<{ v2_pilot_name: string | null; last_pilot_name: string | null }>();
      for (const r of latestRows || []) {
        registerPilot(r.v2_pilot_name);
        registerPilot(r.last_pilot_name);
      }
    } catch {
      // Non-fatal
    }

    // Seed pilot list from distinct scheduled pilots (small table)
    const { results: allSchedPilots } = await env.DB.prepare(
      "SELECT DISTINCT pilot_name FROM viber_flight_schedules ORDER BY pilot_name ASC"
    ).all<{ pilot_name: string }>();
    for (const r of allSchedPilots || []) {
      registerPilot(r.pilot_name);
    }

    // 1. Load scheduled flights across entire [analysisStart .. analysisEnd] in one indexed query
    const { results: schedRows } = await env.DB.prepare(
      `SELECT id, flight_date, aircraft, pilot_name, from_location, to_location, route_stops_json, flight_time, notes
       FROM viber_flight_schedules
       WHERE flight_date >= ? AND flight_date <= ?
       ORDER BY flight_date ASC, pilot_name ASC, COALESCE(flight_time, '99:99') ASC, id ASC`
    )
      .bind(analysisStart, analysisEnd)
      .all<ViberScheduleRow>();

    for (const row of schedRows || []) {
      const pKey = registerPilot(row.pilot_name);
      if (!pKey) continue;
      const act = getActivity(row.flight_date, pKey);
      act.scheduledSectors.push({
        id: row.id,
        aircraft: row.aircraft,
        fromLocation: row.from_location,
        toLocation: row.to_location,
        routeLabel: buildScheduledRouteLabel(row),
        flightTime: row.flight_time || null,
        notes: row.notes || null,
      });
      if (row.aircraft) act.aircraftSet.add(row.aircraft);
    }

    // Shared Drive archive cache so each purged month is loaded at most once
    const driveArchiveCache = new Map<string, RangeFlightReportData | null>();
    const loadDriveMonth = async (monthYm: string): Promise<RangeFlightReportData | null> => {
      if (driveArchiveCache.has(monthYm)) return driveArchiveCache.get(monthYm) ?? null;
      const res = await loadMonthArchiveFromDrive(env, monthYm);
      const summary = res.ok && res.summary ? res.summary : null;
      driveArchiveCache.set(monthYm, summary);
      return summary;
    };

    // 2. Load detailed flown flight summary for displayed range dates <= todayNpt
    const rangeTelemetryDates = rangeDates.filter((d) => d <= todayNpt);
    if (rangeTelemetryDates.length > 0) {
      const rangeTelStart = rangeTelemetryDates[0];
      const rangeTelEnd = rangeTelemetryDates[rangeTelemetryDates.length - 1];
      const report = await loadFlightSummaryForRange(env.DB, rangeTelStart, rangeTelEnd, {
        allowCachedSummaryFallback: true,
        loadMonthFromDrive: loadDriveMonth,
      });

      for (const dbDay of report.dailyBreakdown || []) {
        dayFlownSource.set(dbDay.nptDate, dbDay.source);
      }

      const allLegs: FlightLegSummary[] = (report.aircraft || [])
        .flatMap((ac) => ac.legs || [])
        .sort((a, b) => a.takeoffMs - b.takeoffMs);

      for (const leg of allLegs) {
        const pKey = registerPilot(leg.pilot);
        if (!pKey) continue;
        const legDate = leg.nptDate;
        if (!legDate) continue;
        const act = getActivity(legDate, pKey);
        act.hasFlownSignal = true;
        act.flownMs += leg.durationMs || 0;
        act.aircraftSet.add(leg.aircraft);
        act.flownLegs.push({
          aircraft: leg.aircraft,
          takeoffNpt: leg.takeoffNpt,
          landingNpt: leg.landingNpt,
          durationText: leg.durationText,
          decimalHours: leg.decimalHours,
          tripId: leg.tripId,
        });
      }
    }

    // 3. Load lightweight pilot-presence data for lookback days [analysisStart .. min(lookbackEnd, todayNpt)]
    // Always prefer live D1 telemetry over cached daily_flight_reports so stale/partial email
    // snapshots never hide flights that appear when viewing the same date in a wider range.
    const lookbackCapEnd = lookbackEnd < todayNpt ? lookbackEnd : todayNpt;
    if (analysisStart <= lookbackCapEnd) {
      const lookbackDates = enumerateNptDates(analysisStart, lookbackCapEnd, LOOKBACK_DAYS + 2);
      const fallbackDates = new Set<string>(lookbackDates);

      const monthsNeeded = Array.from(new Set(lookbackDates.map((d) => d.slice(0, 7))));
      const monthHasD1 = new Map<string, boolean>();
      await Promise.all(
        monthsNeeded.map(async (ym) => {
          const yr = Number(ym.slice(0, 4));
          const mo = Number(ym.slice(5, 7));
          const lastDay = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
          const mStart = getNptDayUtcBounds(`${ym}-01`).startIso;
          const mEnd = getNptDayUtcBounds(`${ym}-${String(lastDay).padStart(2, "0")}`).endIso;
          const hit = await env.DB.prepare(
            "SELECT 1 FROM v2track_positions WHERE pos_time >= ? AND pos_time < ? LIMIT 1"
          )
            .bind(mStart, mEnd)
            .first();
          monthHasD1.set(ym, Boolean(hit));
        })
      );

      const d1Dates = lookbackDates.filter((d) => monthHasD1.get(d.slice(0, 7)));
      const purgedDates = lookbackDates.filter((d) => !monthHasD1.get(d.slice(0, 7)));

      // 3a. Query partial index idx_v2track_pilot_time grouped by exact NPT date (+5h45m = +345m)
      // Returns ~1 row per (day, aircraft, pilot) instead of thousands of raw GPS pings.
      if (d1Dates.length > 0) {
        const lbStartIso = getNptDayUtcBounds(d1Dates[0]).startIso;
        const lbEndIso = getNptDayUtcBounds(d1Dates[d1Dates.length - 1]).endIso;
        const d1DateSet = new Set(d1Dates);
        const { results: pilotDays } = await env.DB.prepare(
          `SELECT strftime('%Y-%m-%d', replace(substr(pos_time, 1, 19), 'T', ' '), '+345 minutes') AS npt_date,
                  unit_id,
                  v2_pilot_name
           FROM v2track_positions
           WHERE pos_time >= ? AND pos_time < ?
             AND v2_pilot_name IS NOT NULL AND v2_pilot_name != ''
           GROUP BY npt_date, unit_id, v2_pilot_name`
        )
          .bind(lbStartIso, lbEndIso)
          .all<{ npt_date: string | null; unit_id: string; v2_pilot_name: string }>();

        for (const row of pilotDays || []) {
          if (!classifyAircraftRegistration(row.unit_id)) continue;
          const ptDate = row.npt_date;
          if (!ptDate || !d1DateSet.has(ptDate)) continue;
          const pKey = registerPilot(row.v2_pilot_name);
          if (!pKey) continue;
          const act = getActivity(ptDate, pKey);
          act.hasFlownSignal = true;
          dayFlownSource.set(ptDate, "telemetry");
          fallbackDates.delete(ptDate);
        }
      }

      // 3b. For older purged months without D1 telemetry, load Google Drive archives first
      if (purgedDates.length > 0) {
        const purgedDateSet = new Set(purgedDates);
        const driveMonths = Array.from(new Set(purgedDates.map((d) => d.slice(0, 7))));
        for (const ym of driveMonths) {
          const archive = await loadDriveMonth(ym);
          if (!archive) continue;
          for (const d of purgedDates) {
            if (d.slice(0, 7) === ym) {
              dayFlownSource.set(d, "google_drive");
              fallbackDates.delete(d);
            }
          }
          for (const ac of archive.aircraft || []) {
            for (const leg of ac.legs || []) {
              const ld = leg.nptDate;
              if (!ld || !purgedDateSet.has(ld)) continue;
              const pKey = registerPilot(leg.pilot);
              if (!pKey) continue;
              const act = getActivity(ld, pKey);
              act.hasFlownSignal = true;
              dayFlownSource.set(ld, "google_drive");
            }
          }
        }
      }

      // 3c. Fallback to cached daily_flight_reports only for dates not covered by live D1 or Drive
      const remFallback = Array.from(fallbackDates).sort();
      if (remFallback.length > 0) {
        const { results: cachedReports } = await env.DB.prepare(
          `SELECT report_date, summary_json
           FROM daily_flight_reports
           WHERE report_date >= ? AND report_date <= ? AND length(report_date) = 10`
        )
          .bind(remFallback[0], remFallback[remFallback.length - 1])
          .all<{ report_date: string; summary_json: string }>();

        for (const row of cachedReports || []) {
          if (!fallbackDates.has(row.report_date)) continue;
          try {
            const parsed = JSON.parse(row.summary_json) as DailyFlightReportData;
            if (parsed && Array.isArray(parsed.pilots)) {
              if (!dayFlownSource.has(row.report_date)) {
                dayFlownSource.set(row.report_date, "cached_summary");
              }
              for (const p of parsed.pilots) {
                const pKey = registerPilot(p.pilot);
                if (!pKey) continue;
                const act = getActivity(row.report_date, pKey);
                if ((p.flightCount || 0) > 0 || (p.totalMs || 0) > 0) {
                  act.hasFlownSignal = true;
                }
              }
            }
          } catch {
            // Ignore malformed cached JSON
          }
        }
      }
    }

    // Include selectedPilot in pilotNames map if caller passed one manually
    if (selectedPilotClean && !pilotNames.has(selectedPilotKey)) {
      pilotNames.set(selectedPilotKey, selectedPilotClean);
    }

    const sortedPilotKeys = Array.from(pilotNames.keys()).sort((a, b) =>
      (pilotNames.get(a) || a).localeCompare(pilotNames.get(b) || b)
    );

    const rangeDateSet = new Set(rangeDates);

    interface PilotSummaryOutput {
      pilot: string;
      workedDaysInRange: number;
      flownDaysInRange: number;
      scheduledDaysInRange: number;
      totalFlownMs: number;
      totalFlownHhmm: string;
      totalFlownDecimal: string;
      flownLegsCount: number;
      scheduledSectorsCount: number;
      maxStreakDays: number;
      streakStartDate: string | null;
      streakEndDate: string | null;
      hitLookbackCap: boolean;
      isSixDayAlert: boolean;
      alertSources: Array<"flown" | "scheduled">;
      alertMessage: string | null;
      recentStrip: Array<{
        date: string;
        weekday: string;
        worked: boolean;
        hasFlown: boolean;
        hasScheduled: boolean;
        streakDays: number;
        isAlert: boolean;
        isToday: boolean;
        isTomorrow: boolean;
      }>;
    }

    const pilotSummaries: PilotSummaryOutput[] = [];
    const workedDatesByPilot = new Map<string, Set<string>>();

    for (const pKey of sortedPilotKeys) {
      const displayName = pilotNames.get(pKey) || pKey;
      const workedDates = new Set<string>();
      const flownDates = new Set<string>();
      const scheduledDates = new Set<string>();

      let workedDaysInRange = 0;
      let flownDaysInRange = 0;
      let scheduledDaysInRange = 0;
      let totalFlownMs = 0;
      let flownLegsCount = 0;
      let scheduledSectorsCount = 0;

      for (const d of allAnalysisDates) {
        const act = activityByDate.get(d)?.get(pKey);
        if (!act) continue;
        const hasFlown = act.hasFlownSignal || act.flownLegs.length > 0;
        const hasSched = act.scheduledSectors.length > 0;
        if (!hasFlown && !hasSched) continue;

        workedDates.add(d);
        if (hasFlown) flownDates.add(d);
        if (hasSched) scheduledDates.add(d);

        if (rangeDateSet.has(d)) {
          workedDaysInRange += 1;
          if (hasFlown) flownDaysInRange += 1;
          if (hasSched) scheduledDaysInRange += 1;
          totalFlownMs += act.flownMs;
          flownLegsCount += act.flownLegs.length;
          scheduledSectorsCount += act.scheduledSectors.length;
        }
      }

      workedDatesByPilot.set(pKey, workedDates);

      // Find contiguous streak segments that touch at least one date in [startDate .. endDate]
      const segments = getContiguousStreakSegments(
        allAnalysisDates,
        workedDates,
        flownDates,
        scheduledDates,
        analysisStart
      );

      let bestSegment: PilotStreakSegment | null = null;
      for (const seg of segments) {
        const touchesRange = seg.startDate <= endDate && seg.endDate >= startDate;
        if (!touchesRange) continue;
        if (
          !bestSegment ||
          seg.length > bestSegment.length ||
          (seg.length === bestSegment.length && seg.endDate > bestSegment.endDate)
        ) {
          bestSegment = seg;
        }
      }

      const maxStreakDays = bestSegment ? bestSegment.length : 0;
      const isSixDayAlert = maxStreakDays >= CONSECUTIVE_DUTY_ALERT_DAYS;
      const alertSources = bestSegment ? bestSegment.sources : [];
      const alertMessage =
        isSixDayAlert && bestSegment
          ? buildPilotAlertMessage(
              displayName,
              bestSegment.length,
              bestSegment.startDate,
              bestSegment.endDate,
              bestSegment.hitLookbackCap,
              bestSegment.sources,
              todayNpt
            )
          : null;

      // Build 7-day rolling strip ending at endDate for visual verification
      const stripStart = shiftNptDate(endDate, -6);
      const stripDates = enumerateNptDates(stripStart, endDate, 7);
      const recentStrip = stripDates.map((sd) => {
        const streak = extractStreakEndingAt(workedDates, sd, analysisStart);
        return {
          date: sd,
          weekday: getWeekdayShort(sd),
          worked: workedDates.has(sd),
          hasFlown: flownDates.has(sd),
          hasScheduled: scheduledDates.has(sd),
          streakDays: streak.streakDays,
          isAlert: streak.streakDays >= CONSECUTIVE_DUTY_ALERT_DAYS,
          isToday: sd === todayNpt,
          isTomorrow: sd === tomorrowNpt,
        };
      });

      const flownFmt = formatDurationParts(totalFlownMs);
      pilotSummaries.push({
        pilot: displayName,
        workedDaysInRange,
        flownDaysInRange,
        scheduledDaysInRange,
        totalFlownMs,
        totalFlownHhmm: flownFmt.hhmmText,
        totalFlownDecimal: flownFmt.decimalHours,
        flownLegsCount,
        scheduledSectorsCount,
        maxStreakDays,
        streakStartDate: bestSegment?.startDate || null,
        streakEndDate: bestSegment?.endDate || null,
        hitLookbackCap: Boolean(bestSegment?.hitLookbackCap),
        isSixDayAlert,
        alertSources,
        alertMessage,
        recentStrip,
      });
    }

    pilotSummaries.sort(
      (a, b) =>
        Number(b.isSixDayAlert) - Number(a.isSixDayAlert) ||
        b.maxStreakDays - a.maxStreakDays ||
        b.workedDaysInRange - a.workedDaysInRange ||
        b.totalFlownMs - a.totalFlownMs ||
        a.pilot.localeCompare(b.pilot)
    );

    const alerts = pilotSummaries.filter((p) => p.isSixDayAlert);

    // Build daily breakdown rows
    const dailyBreakdown: Array<{
      date: string;
      weekday: string;
      isToday: boolean;
      isTomorrow: boolean;
      isFuture: boolean;
      pilot: string | null;
      worked: boolean;
      hasFlown: boolean;
      hasScheduled: boolean;
      aircrafts: string[];
      flownMs: number;
      flownHhmm: string;
      flownDecimal: string;
      flownLegsCount: number;
      flownLegs: FlownLegCompact[];
      scheduledSectorsCount: number;
      scheduledSectors: ScheduledSectorCompact[];
      streakDaysEndingHere: number;
      streakStartDate: string | null;
      hitLookbackCap: boolean;
      isStreakAlert: boolean;
      source: DayPilotActivity["source"];
    }> = [];

    for (const d of rangeDates) {
      const weekday = getWeekdayShort(d);
      const isToday = d === todayNpt;
      const isTomorrow = d === tomorrowNpt;
      const isFuture = d > todayNpt;
      const dSource = dayFlownSource.get(d) || "telemetry";

      if (selectedPilotKey) {
        const displayName = pilotNames.get(selectedPilotKey) || selectedPilotClean;
        const act = activityByDate.get(d)?.get(selectedPilotKey) || createEmptyActivity();
        const hasFlown = act.hasFlownSignal || act.flownLegs.length > 0;
        const hasSched = act.scheduledSectors.length > 0;
        const worked = hasFlown || hasSched;
        const workedDates = workedDatesByPilot.get(selectedPilotKey) || new Set<string>();
        const streak = extractStreakEndingAt(workedDates, d, analysisStart);
        const flownFmt = formatDurationParts(act.flownMs);

        dailyBreakdown.push({
          date: d,
          weekday,
          isToday,
          isTomorrow,
          isFuture,
          pilot: displayName,
          worked,
          hasFlown,
          hasScheduled: hasSched,
          aircrafts: Array.from(act.aircraftSet).sort(),
          flownMs: act.flownMs,
          flownHhmm: flownFmt.hhmmText,
          flownDecimal: flownFmt.decimalHours,
          flownLegsCount: act.flownLegs.length,
          flownLegs: act.flownLegs,
          scheduledSectorsCount: act.scheduledSectors.length,
          scheduledSectors: act.scheduledSectors,
          streakDaysEndingHere: streak.streakDays,
          streakStartDate: streak.startDate,
          hitLookbackCap: streak.hitLookbackCap,
          isStreakAlert: streak.streakDays >= CONSECUTIVE_DUTY_ALERT_DAYS,
          source: resolveActivitySource(act, dSource),
        });
      } else {
        const dayMap = activityByDate.get(d);
        const activeKeys = dayMap
          ? Array.from(dayMap.keys())
              .filter((k) => {
                const a = dayMap.get(k);
                return a && (a.hasFlownSignal || a.flownLegs.length > 0 || a.scheduledSectors.length > 0);
              })
              .sort((a, b) => (pilotNames.get(a) || a).localeCompare(pilotNames.get(b) || b))
          : [];

        if (activeKeys.length === 0) {
          dailyBreakdown.push({
            date: d,
            weekday,
            isToday,
            isTomorrow,
            isFuture,
            pilot: null,
            worked: false,
            hasFlown: false,
            hasScheduled: false,
            aircrafts: [],
            flownMs: 0,
            flownHhmm: "0h 00m",
            flownDecimal: "0.00",
            flownLegsCount: 0,
            flownLegs: [],
            scheduledSectorsCount: 0,
            scheduledSectors: [],
            streakDaysEndingHere: 0,
            streakStartDate: null,
            hitLookbackCap: false,
            isStreakAlert: false,
            source: "none",
          });
        } else {
          for (const pKey of activeKeys) {
            const act = dayMap!.get(pKey)!;
            const displayName = pilotNames.get(pKey) || pKey;
            const hasFlown = act.hasFlownSignal || act.flownLegs.length > 0;
            const hasSched = act.scheduledSectors.length > 0;
            const workedDates = workedDatesByPilot.get(pKey) || new Set<string>();
            const streak = extractStreakEndingAt(workedDates, d, analysisStart);
            const flownFmt = formatDurationParts(act.flownMs);

            dailyBreakdown.push({
              date: d,
              weekday,
              isToday,
              isTomorrow,
              isFuture,
              pilot: displayName,
              worked: true,
              hasFlown,
              hasScheduled: hasSched,
              aircrafts: Array.from(act.aircraftSet).sort(),
              flownMs: act.flownMs,
              flownHhmm: flownFmt.hhmmText,
              flownDecimal: flownFmt.decimalHours,
              flownLegsCount: act.flownLegs.length,
              flownLegs: act.flownLegs,
              scheduledSectorsCount: act.scheduledSectors.length,
              scheduledSectors: act.scheduledSectors,
              streakDaysEndingHere: streak.streakDays,
              streakStartDate: streak.startDate,
              hitLookbackCap: streak.hitLookbackCap,
              isStreakAlert: streak.streakDays >= CONSECUTIVE_DUTY_ALERT_DAYS,
              source: resolveActivitySource(act, dSource),
            });
          }
        }
      }
    }

    return jsonResponse({
      success: true,
      todayNpt,
      tomorrowNpt,
      weekStartNpt: currentWeek.start,
      weekEndNpt: currentWeek.end,
      startDate,
      endDate,
      daysCount: rangeDates.length,
      selectedPilot: selectedPilotKey ? pilotNames.get(selectedPilotKey) || selectedPilotClean : "",
      alertThresholdDays: CONSECUTIVE_DUTY_ALERT_DAYS,
      lookbackDays: LOOKBACK_DAYS,
      pilots: sortedPilotKeys.map((k) => pilotNames.get(k) || k),
      pilotSummaries,
      alerts,
      dailyBreakdown,
    });
  } catch (error) {
    console.error("pilot-duty GET error:", error);
    const msg = error instanceof Error ? error.message : "Failed to load pilot duty report";
    return errorResponse(msg, 500);
  }
};
