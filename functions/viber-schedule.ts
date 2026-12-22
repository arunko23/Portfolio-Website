import {
  AuthEnv,
  errorResponse,
  getSessionUser,
  isDeveloperAuthorized,
  jsonResponse,
} from "./_shared/auth";
import { ensureAppTables } from "./_shared/db";
import { hasEmailProvider, sendEmail } from "./_shared/email";
import {
  ensureV2TrackTables,
  getTodayNptDate,
  shiftNptDate,
  TARGET_AIRCRAFT,
} from "./_shared/v2track";

interface ViberEnv extends AuthEnv {
  DB: D1Database;
  CRON_SECRET?: string;
  VIBER_BOT_TOKEN?: string;
  VIBER_ADMIN_ID?: string;
  VIBER_WEBHOOK_URL?: string;
}

interface ScheduleRow {
  id: number;
  flight_date: string;
  aircraft: string;
  pilot_name: string;
  from_location: string;
  to_location: string;
  flight_time: string | null;
  notes: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string | null;
}

interface DispatchRow {
  flight_date: string;
  dispatched_at: string;
  trigger_source: string;
  viber_posted: number;
  emailed_count: number;
  message_text: string;
}

interface RecipientRow {
  id: number;
  name: string;
  email: string;
  role: string;
}

let viberTablesEnsured = false;

async function ensureViberTables(db: D1Database): Promise<void> {
  if (viberTablesEnsured) return;
  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS viber_flight_schedules (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        flight_date     TEXT NOT NULL,
        aircraft        TEXT NOT NULL,
        pilot_name      TEXT NOT NULL,
        from_location   TEXT NOT NULL,
        to_location     TEXT NOT NULL,
        flight_time     TEXT,
        notes           TEXT,
        created_by_name TEXT,
        created_at      TEXT NOT NULL,
        updated_at      TEXT
      )
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_viber_sched_date
      ON viber_flight_schedules (flight_date DESC, id ASC)
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS viber_dispatches (
        flight_date    TEXT PRIMARY KEY,
        dispatched_at  TEXT NOT NULL,
        trigger_source TEXT NOT NULL DEFAULT 'scheduled',
        viber_posted   INTEGER NOT NULL DEFAULT 0,
        emailed_count  INTEGER NOT NULL DEFAULT 0,
        message_text   TEXT NOT NULL
      )
    `),
  ]);
  viberTablesEnsured = true;
}

function constantTimeStrEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function isValidDateStr(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function escapeHtml(str: string | null | undefined): string {
  return String(str ?? "")
    .split("&").join("&amp;")
    .split("<").join("&lt;")
    .split(">").join("&gt;")
    .split('"').join("&quot;")
    .split("'").join("&#39;");
}

async function authorizeViberActor(
  request: Request,
  env: ViberEnv
): Promise<{
  allowed: boolean;
  actorName: string;
  actorEmail?: string;
  status: number;
  error?: string;
}> {
  await ensureAppTables(env.DB);
  await ensureViberTables(env.DB);

  if (isDeveloperAuthorized(request, env)) {
    return { allowed: true, actorName: "Developer / Admin", status: 200 };
  }

  const cronKey = env.CRON_SECRET?.trim();
  const providedCron = request.headers.get("X-Cron-Key")?.trim() || "";
  if (cronKey && providedCron && constantTimeStrEqual(providedCron, cronKey)) {
    return { allowed: true, actorName: "Scheduled Cron", status: 200 };
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return {
      allowed: false,
      actorName: "",
      status: 401,
      error: "Sign in with approved Live Fleet access or enter Developer Key",
    };
  }
  if (user.role !== "authorizer" && user.fleet_access !== 1) {
    return {
      allowed: false,
      actorName: "",
      status: 403,
      error: "Live Fleet or Approver permission required to access /viber",
    };
  }
  return {
    allowed: true,
    actorName: user.name,
    actorEmail: user.email,
    status: 200,
  };
}

function formatReadableDate(dateStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return dateStr;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function buildViberMessageText(
  flightDate: string,
  rows: ScheduleRow[],
  pilotFilter?: string
): string {
  const filtered = pilotFilter
    ? rows.filter((r) => r.pilot_name.toLowerCase() === pilotFilter.toLowerCase())
    : rows;

  const dateLabel = formatReadableDate(flightDate);
  if (filtered.length === 0) {
    return pilotFilter
      ? `Flight Schedule — ${dateLabel}\nPilot: ${pilotFilter}\nNo flights scheduled.`
      : `Flight Schedule — ${dateLabel}\nNo flights scheduled.`;
  }

  const byPilot = new Map<string, ScheduleRow[]>();
  for (const r of filtered) {
    const key = r.pilot_name.trim();
    const list = byPilot.get(key) || [];
    list.push(r);
    byPilot.set(key, list);
  }

  const lines: string[] = [];
  if (pilotFilter) {
    lines.push(`*Flight Schedule — ${dateLabel}*`);
    lines.push(`*Pilot:* ${pilotFilter} (${filtered.length} sector${filtered.length === 1 ? "" : "s"})`);
  } else {
    lines.push(`*Kailash Heli Flight Schedule — ${dateLabel}*`);
    lines.push(`Total Sectors: ${filtered.length}`);
  }
  lines.push("");

  for (const [pilot, legs] of byPilot.entries()) {
    if (!pilotFilter) {
      lines.push(`*Pilot: ${pilot}* (${legs.length} sector${legs.length === 1 ? "" : "s"})`);
    }
    legs.forEach((leg, idx) => {
      const timePart = leg.flight_time ? `[${leg.flight_time}] ` : "";
      const acPart = leg.aircraft ? `(${leg.aircraft}) ` : "";
      const notePart = leg.notes ? ` — ${leg.notes}` : "";
      lines.push(`${idx + 1}. ${timePart}${acPart}${leg.from_location} -> ${leg.to_location}${notePart}`);
    });
    lines.push("");
  }

  return lines.join("\n").trim();
}

async function loadKnownPilots(db: D1Database): Promise<string[]> {
  const pilotSet = new Set<string>();

  const { results: schedPilots } = await db
    .prepare("SELECT DISTINCT pilot_name FROM viber_flight_schedules ORDER BY pilot_name ASC")
    .all<{ pilot_name: string }>();
  for (const r of schedPilots || []) {
    const name = String(r.pilot_name || "").trim();
    if (name) pilotSet.add(name);
  }

  try {
    await ensureV2TrackTables(db);
    // Read cached latest pilot names first (~1 row per ESN)
    const { results: latestRows } = await db
      .prepare("SELECT v2_pilot_name, last_pilot_name FROM v2track_latest")
      .all<{ v2_pilot_name: string | null; last_pilot_name: string | null }>();
    for (const r of latestRows || []) {
      for (const raw of [r.v2_pilot_name, r.last_pilot_name]) {
        const name = String(raw || "").trim();
        if (name && name !== "-" && name.toLowerCase() !== "unknown") {
          pilotSet.add(name);
        }
      }
    }

    // Read a strictly bounded sample of recent pilot rows (no SQL DISTINCT, which would
    // scan the entire partial index when fewer than LIMIT distinct pilots exist)
    const { results: v2Pilots } = await db
      .prepare(
        `SELECT v2_pilot_name
         FROM v2track_positions
         WHERE v2_pilot_name IS NOT NULL AND v2_pilot_name != ''
         ORDER BY pos_time DESC
         LIMIT 200`
      )
      .all<{ v2_pilot_name: string }>();
    for (const r of v2Pilots || []) {
      const name = String(r.v2_pilot_name || "").trim();
      if (name && name !== "-" && name.toLowerCase() !== "unknown") {
        pilotSet.add(name);
      }
    }
  } catch {
    // Non-fatal if v2track telemetry is empty
  }

  return Array.from(pilotSet).sort((a, b) => a.localeCompare(b));
}

async function loadScheduleState(db: D1Database, selectedDate: string, pilotFilter?: string) {
  const { results: dateRows } = await db
    .prepare(
      `SELECT id, flight_date, aircraft, pilot_name, from_location, to_location,
              flight_time, notes, created_by_name, created_at, updated_at
       FROM viber_flight_schedules
       WHERE flight_date = ?
       ORDER BY pilot_name ASC, COALESCE(flight_time, '99:99') ASC, id ASC`
    )
    .bind(selectedDate)
    .all<ScheduleRow>();

  const entries = dateRows || [];

  // Everyday log summary grouped by date (last 45 days / upcoming dates)
  const { results: recentRows } = await db
    .prepare(
      `SELECT id, flight_date, aircraft, pilot_name, from_location, to_location,
              flight_time, notes, created_by_name, created_at, updated_at
       FROM viber_flight_schedules
       ORDER BY flight_date DESC, pilot_name ASC, COALESCE(flight_time, '99:99') ASC, id ASC
       LIMIT 300`
    )
    .all<ScheduleRow>();

  const dayMap = new Map<
    string,
    {
      flight_date: string;
      sectorsCount: number;
      pilots: string[];
      aircrafts: string[];
      legs: ScheduleRow[];
    }
  >();
  for (const r of recentRows || []) {
    if (pilotFilter && r.pilot_name.toLowerCase() !== pilotFilter.toLowerCase()) continue;
    let bucket = dayMap.get(r.flight_date);
    if (!bucket) {
      bucket = {
        flight_date: r.flight_date,
        sectorsCount: 0,
        pilots: [],
        aircrafts: [],
        legs: [],
      };
      dayMap.set(r.flight_date, bucket);
    }
    bucket.sectorsCount += 1;
    if (!bucket.pilots.includes(r.pilot_name)) bucket.pilots.push(r.pilot_name);
    if (!bucket.aircrafts.includes(r.aircraft)) bucket.aircrafts.push(r.aircraft);
    bucket.legs.push(r);
  }

  const dispatchRow = await db
    .prepare(
      `SELECT flight_date, dispatched_at, trigger_source, viber_posted, emailed_count, message_text
       FROM viber_dispatches
       WHERE flight_date = ?`
    )
    .bind(selectedDate)
    .first<DispatchRow>();

  const pilots = await loadKnownPilots(db);
  const todayNpt = getTodayNptDate();
  const tomorrowNpt = shiftNptDate(todayNpt, 1);

  return {
    todayNpt,
    tomorrowNpt,
    selectedDate,
    sendOnDate: shiftNptDate(selectedDate, -1),
    entries,
    messageText: buildViberMessageText(selectedDate, entries, pilotFilter),
    allPilotsMessageText: buildViberMessageText(selectedDate, entries),
    everydayLogs: Array.from(dayMap.values()),
    pilots,
    aircraftOptions: [...TARGET_AIRCRAFT],
    dispatchStatus: dispatchRow || null,
  };
}

async function tryDirectViberPost(env: ViberEnv, messageText: string): Promise<boolean> {
  const webhookUrl = env.VIBER_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    try {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: messageText }),
      });
      if (res.ok) return true;
    } catch (e) {
      console.error("VIBER_WEBHOOK_URL post failed:", e);
    }
  }

  const botToken = env.VIBER_BOT_TOKEN?.trim();
  const adminId = env.VIBER_ADMIN_ID?.trim();
  if (botToken && adminId) {
    try {
      const res = await fetch("https://chatapi.viber.com/pa/post", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Viber-Auth-Token": botToken,
        },
        body: JSON.stringify({
          from: adminId,
          type: "text",
          text: messageText,
        }),
      });
      if (res.ok) {
        const body = (await res.json()) as { status?: number };
        if (body?.status === 0) return true;
      }
    } catch (e) {
      console.error("Viber PA post failed:", e);
    }
  }
  return false;
}

export const onRequestGet: PagesFunction<ViberEnv> = async (context) => {
  const { request, env } = context;
  try {
    const authz = await authorizeViberActor(request, env);
    if (!authz.allowed) {
      return errorResponse(authz.error || "Unauthorized", authz.status);
    }

    const url = new URL(request.url);
    const todayNpt = getTodayNptDate();
    const defaultDate = shiftNptDate(todayNpt, 1);
    const reqDate = url.searchParams.get("date")?.trim() || defaultDate;
    if (!isValidDateStr(reqDate)) {
      return errorResponse("Invalid date format (expected YYYY-MM-DD)", 400);
    }
    const pilot = url.searchParams.get("pilot")?.trim() || undefined;

    const state = await loadScheduleState(env.DB, reqDate, pilot);
    return jsonResponse({
      success: true,
      actorName: authz.actorName,
      emailConfigured: hasEmailProvider(env),
      ...state,
    });
  } catch (err) {
    console.error("viber-schedule GET error:", err);
    return errorResponse(
      err instanceof Error ? err.message : "Failed to load schedule",
      500
    );
  }
};

export const onRequestPost: PagesFunction<ViberEnv> = async (context) => {
  const { request, env } = context;
  try {
    const authz = await authorizeViberActor(request, env);
    if (!authz.allowed) {
      return errorResponse(authz.error || "Unauthorized", authz.status);
    }

    let body: {
      action?: "add" | "update" | "delete" | "dispatch-tomorrow" | "dispatch-date";
      id?: number;
      flightDate?: string;
      date?: string;
      aircraft?: string;
      pilotName?: string;
      fromLocation?: string;
      toLocation?: string;
      flightTime?: string;
      notes?: string;
      pilotFilter?: string;
      force?: boolean;
      manual?: boolean;
    } = {};

    try {
      body = (await request.json()) as typeof body;
    } catch {
      body = {};
    }

    const action = body.action || "add";
    const nowIso = new Date().toISOString();

    if (action === "add") {
      const flightDate = String(body.flightDate || "").trim();
      const aircraft = String(body.aircraft || "").trim();
      const pilotName = String(body.pilotName || "").trim();
      const fromLocation = String(body.fromLocation || "").trim();
      const toLocation = String(body.toLocation || "").trim();
      const flightTime = String(body.flightTime || "").trim() || null;
      const notes = String(body.notes || "").trim() || null;

      if (!isValidDateStr(flightDate)) {
        return errorResponse("Valid flight date (YYYY-MM-DD) is required", 400);
      }
      if (!aircraft || !pilotName || !fromLocation || !toLocation) {
        return errorResponse(
          "Aircraft, Pilot, From location, and To location are required",
          400
        );
      }

      await env.DB.prepare(
        `INSERT INTO viber_flight_schedules (
           flight_date, aircraft, pilot_name, from_location, to_location,
           flight_time, notes, created_by_name, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          flightDate,
          aircraft,
          pilotName,
          fromLocation,
          toLocation,
          flightTime,
          notes,
          authz.actorName,
          nowIso
        )
        .run();

      const state = await loadScheduleState(env.DB, flightDate, body.pilotFilter);
      return jsonResponse({ success: true, ...state });
    }

    if (action === "update") {
      const id = Number(body.id);
      const flightDate = String(body.flightDate || "").trim();
      const aircraft = String(body.aircraft || "").trim();
      const pilotName = String(body.pilotName || "").trim();
      const fromLocation = String(body.fromLocation || "").trim();
      const toLocation = String(body.toLocation || "").trim();
      const flightTime = String(body.flightTime || "").trim() || null;
      const notes = String(body.notes || "").trim() || null;

      if (!Number.isFinite(id) || id <= 0) {
        return errorResponse("Valid schedule ID is required", 400);
      }
      if (!isValidDateStr(flightDate) || !aircraft || !pilotName || !fromLocation || !toLocation) {
        return errorResponse("Date, Aircraft, Pilot, From, and To are required", 400);
      }

      await env.DB.prepare(
        `UPDATE viber_flight_schedules
         SET flight_date = ?, aircraft = ?, pilot_name = ?, from_location = ?,
             to_location = ?, flight_time = ?, notes = ?, updated_at = ?
         WHERE id = ?`
      )
        .bind(
          flightDate,
          aircraft,
          pilotName,
          fromLocation,
          toLocation,
          flightTime,
          notes,
          nowIso,
          id
        )
        .run();

      const state = await loadScheduleState(env.DB, flightDate, body.pilotFilter);
      return jsonResponse({ success: true, ...state });
    }

    if (action === "delete") {
      const id = Number(body.id);
      if (!Number.isFinite(id) || id <= 0) {
        return errorResponse("Valid schedule ID is required", 400);
      }
      const existing = await env.DB.prepare(
        "SELECT flight_date FROM viber_flight_schedules WHERE id = ?"
      )
        .bind(id)
        .first<{ flight_date: string }>();

      await env.DB.prepare("DELETE FROM viber_flight_schedules WHERE id = ?")
        .bind(id)
        .run();

      const targetDate =
        body.flightDate && isValidDateStr(body.flightDate)
          ? body.flightDate
          : existing?.flight_date || shiftNptDate(getTodayNptDate(), 1);
      const state = await loadScheduleState(env.DB, targetDate, body.pilotFilter);
      return jsonResponse({ success: true, ...state });
    }

    if (action === "dispatch-tomorrow" || action === "dispatch-date") {
      const todayNpt = getTodayNptDate();
      const targetDate =
        body.date && isValidDateStr(body.date.trim())
          ? body.date.trim()
          : body.flightDate && isValidDateStr(body.flightDate.trim())
            ? body.flightDate.trim()
            : shiftNptDate(todayNpt, 1);

      const force = Boolean(body.force);
      const isManual = action === "dispatch-date" || Boolean(body.manual);

      if (!isManual && !force) {
        const prev = await env.DB.prepare(
          "SELECT flight_date, dispatched_at, emailed_count, viber_posted FROM viber_dispatches WHERE flight_date = ?"
        )
          .bind(targetDate)
          .first<DispatchRow>();
        if (prev && (prev.emailed_count > 0 || prev.viber_posted > 0)) {
          return jsonResponse({
            success: true,
            alreadySent: true,
            targetDate,
            dispatchStatus: prev,
          });
        }
      }

      const { results: schedRows } = await env.DB.prepare(
        `SELECT id, flight_date, aircraft, pilot_name, from_location, to_location,
                flight_time, notes, created_by_name, created_at, updated_at
         FROM viber_flight_schedules
         WHERE flight_date = ?
         ORDER BY pilot_name ASC, COALESCE(flight_time, '99:99') ASC, id ASC`
      )
        .bind(targetDate)
        .all<ScheduleRow>();

      const rows = schedRows || [];
      if (rows.length === 0) {
        return jsonResponse({
          success: true,
          skipped: true,
          targetDate,
          reason: `No flights scheduled for ${targetDate}`,
        });
      }

      const messageText = buildViberMessageText(targetDate, rows, body.pilotFilter);
      const viberPosted = await tryDirectViberPost(env, messageText);

      let emailedCount = 0;
      if (hasEmailProvider(env)) {
        const { results: recipients } = await env.DB.prepare(
          `SELECT id, name, email, role
           FROM users
           WHERE (role = 'authorizer' OR fleet_access = 1)
             AND email IS NOT NULL AND TRIM(email) != ''`
        ).all<RecipientRow>();

        const originUrl = new URL(request.url).origin;
        const viberPageUrl = `${originUrl}/viber?date=${encodeURIComponent(targetDate)}`;
        const readableDate = formatReadableDate(targetDate);
        const subject = `MapLocate Viber Flight Schedule — ${readableDate}`;
        const textBody = `${messageText}\n\nOpen /viber to copy or send directly in Viber:\n${viberPageUrl}`;
        const htmlBody = `
          <div style="font-family:Arial,sans-serif;max-width:580px;margin:0 auto;padding:20px;background:#fff;border:1px solid #dadce0;border-radius:12px;">
            <h2 style="margin:0 0 6px;color:#202124;font-size:18px;">Viber Flight Schedule Ready — ${escapeHtml(readableDate)}</h2>
            <p style="margin:0 0 14px;color:#5f6368;font-size:13px;">
              Copy this summary into Viber or tap the button below to open <code>/viber</code> directly on your phone.
            </p>
            <pre style="white-space:pre-wrap;background:#f8f9fa;border:1px solid #dadce0;border-radius:10px;padding:14px;font-family:inherit;font-size:13.5px;line-height:1.5;color:#202124;">${escapeHtml(messageText)}</pre>
            <div style="margin-top:16px;">
              <a href="${escapeHtml(viberPageUrl)}" style="display:inline-block;background:#7360f2;color:#fff;text-decoration:none;padding:10px 18px;border-radius:999px;font-weight:600;font-size:13px;">Open /viber &amp; Send in Viber</a>
            </div>
          </div>`;

        for (const r of recipients || []) {
          const res = await sendEmail(env, {
            to: r.email,
            toName: r.name,
            subject,
            text: textBody,
            html: htmlBody,
          });
          if (res.sent) emailedCount += 1;
        }
      }

      await env.DB.prepare(
        `INSERT OR REPLACE INTO viber_dispatches
         (flight_date, dispatched_at, trigger_source, viber_posted, emailed_count, message_text)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
        .bind(
          targetDate,
          nowIso,
          isManual ? "manual" : "scheduled",
          viberPosted ? 1 : 0,
          emailedCount,
          messageText
        )
        .run();

      const state = await loadScheduleState(env.DB, targetDate, body.pilotFilter);
      return jsonResponse({
        success: true,
        targetDate,
        viberPosted,
        emailedCount,
        ...state,
      });
    }

    return errorResponse("Invalid action", 400);
  } catch (err) {
    console.error("viber-schedule POST error:", err);
    return errorResponse(
      err instanceof Error ? err.message : "Failed to process schedule",
      500
    );
  }
};
