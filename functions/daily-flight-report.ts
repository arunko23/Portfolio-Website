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
  formatNptTime,
  getNptDayUtcBounds,
  getNptRetentionInfo,
  getPreviousMonthRangeNpt,
  getPreviousWeekRangeNpt,
  getTodayNptDate,
  loadFlightSummaryForRange,
  pollAndSyncV2Track,
  pruneExpiredTelemetry,
  RangeFlightReportData,
  shiftNptDate,
  TARGET_AIRCRAFT,
} from "./_shared/v2track";

interface ReportEnv extends AuthEnv {
  DB: D1Database;
  V2TRACK_USER?: string;
  V2TRACK_PW?: string;
  CRON_SECRET?: string;
}

interface RecipientRow {
  id: number;
  name: string;
  email: string;
  role: string;
}

interface SentLogRow {
  report_date: string;
  sent_at: string;
  recipients_count: number;
  failed_count: number;
  trigger_source?: string | null;
  scheduled_sent_at?: string | null;
}

function escapeHtml(str: string | null | undefined): string {
  return String(str ?? "")
    .split("&").join("&amp;")
    .split("<").join("&lt;")
    .split(">").join("&gt;")
    .split('"').join("&quot;")
    .split("'").join("&#39;");
}

function constantTimeStrEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function authorizeReportActor(
  request: Request,
  env: ReportEnv
): Promise<{
  allowed: boolean;
  actorEmail?: string;
  actorName?: string;
  status: number;
  error?: string;
}> {
  await ensureAppTables(env.DB);
  await ensureV2TrackTables(env.DB);

  if (isDeveloperAuthorized(request, env)) {
    return { allowed: true, actorName: "Developer / Cron", status: 200 };
  }

  const cronKey = env.CRON_SECRET?.trim();
  const providedCron = request.headers.get("X-Cron-Key")?.trim() || "";
  if (cronKey && providedCron && constantTimeStrEqual(providedCron, cronKey)) {
    return { allowed: true, actorName: "Scheduled Cron", status: 200 };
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
      error: "Only the Fleet Approver or Developer can access daily flight reports",
    };
  }
  return {
    allowed: true,
    actorEmail: actor.email,
    actorName: actor.name,
    status: 200,
  };
}

async function loadFleetRecipients(db: D1Database): Promise<RecipientRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, name, email, role
       FROM users
       WHERE (role = 'authorizer' OR fleet_access = 1)
         AND email IS NOT NULL
         AND TRIM(email) != ''
       ORDER BY (CASE WHEN role = 'authorizer' THEN 0 ELSE 1 END), name ASC`
    )
    .all<RecipientRow>();
  return results || [];
}

function renderAircraftCardHtml(ac: RangeFlightReportData["aircraft"][number]): string {
  const plural = ac.flightCount === 1 ? "" : "s";
  return `
      <div style="flex:1 1 200px;background:#f8f9fa;border:1px solid #dadce0;border-radius:10px;padding:14px;">
        <div style="font-size:12px;font-weight:700;color:#5f6368;letter-spacing:0.04em;">${escapeHtml(ac.aircraft)}</div>
        <div style="font-size:24px;font-weight:700;color:#1a73e8;margin:4px 0;">${escapeHtml(ac.hhmmText)}</div>
        <div style="font-size:13px;color:#3c4043;">${escapeHtml(ac.decimalHours)} hrs &middot; ${ac.flightCount} flight${plural}</div>
      </div>`;
}

function renderPilotRowHtml(p: RangeFlightReportData["pilots"][number]): string {
  const aircraftCells = TARGET_AIRCRAFT.map((reg) => {
    const stat = p.byAircraft?.[reg];
    const cellText = stat && stat.totalMs > 0 ? escapeHtml(stat.hhmmText) : "&mdash;";
    return `<td style="padding:10px 12px;border-top:1px solid #e8eaed;color:#3c4043;">${cellText}</td>`;
  }).join("");
  return `
          <tr>
            <td style="padding:10px 12px;border-top:1px solid #e8eaed;font-weight:600;color:#202124;">${escapeHtml(p.pilot)}</td>
            <td style="padding:10px 12px;border-top:1px solid #e8eaed;color:#137333;font-weight:700;">${escapeHtml(p.hhmmText)} <span style="font-weight:400;color:#5f6368;">(${escapeHtml(p.decimalHours)} hrs)</span></td>
            ${aircraftCells}
          </tr>`;
}

function renderLegRowHtml(leg: RangeFlightReportData["aircraft"][number]["legs"][number]): string {
  return `
            <tr>
              <td style="padding:8px 10px;border-top:1px solid #e8eaed;font-weight:600;">${escapeHtml(leg.aircraft)}</td>
              <td style="padding:8px 10px;border-top:1px solid #e8eaed;">${escapeHtml(leg.takeoffNpt)} &rarr; ${escapeHtml(leg.landingNpt)}</td>
              <td style="padding:8px 10px;border-top:1px solid #e8eaed;">${escapeHtml(leg.pilot)}</td>
              <td style="padding:8px 10px;border-top:1px solid #e8eaed;">${escapeHtml(leg.durationText)} (${escapeHtml(leg.decimalHours)}h)</td>
            </tr>`;
}

function renderDailyBreakdownRowHtml(day: RangeFlightReportData["dailyBreakdown"][number]): string {
  const aircraftCells = TARGET_AIRCRAFT.map((reg) => {
    const stat = day.byAircraft?.[reg];
    const cellText = stat && stat.totalMs > 0 ? escapeHtml(stat.hhmmText) : "&mdash;";
    return `<td style="padding:8px 10px;border-top:1px solid #e8eaed;">${cellText}</td>`;
  }).join("");
  return `
            <tr>
              <td style="padding:8px 10px;border-top:1px solid #e8eaed;font-weight:600;">${escapeHtml(day.nptDate)}</td>
              ${aircraftCells}
              <td style="padding:8px 10px;border-top:1px solid #e8eaed;font-weight:600;">${escapeHtml(day.hhmmText)} (${escapeHtml(day.decimalHours)}h)</td>
              <td style="padding:8px 10px;border-top:1px solid #e8eaed;">${day.flightCount}</td>
            </tr>`;
}

const FLEET_REG_LIST_TEXT = "9N-AMT, 9N-AML & 9N-AJJ";

function buildReportEmail(
  report: RangeFlightReportData,
  options?: {
    isTest?: boolean;
    asOfNpt?: string | null;
    periodKind?: "daily" | "weekly" | "monthly" | "range";
    periodTitle?: string;
  }
): { subject: string; text: string; html: string } {
  const isTest = Boolean(options?.isTest);
  const asOfNpt = options?.asOfNpt || null;
  const periodKind = options?.periodKind || (report.daysCount > 1 ? "range" : "daily");
  const prefix = isTest ? "[TEST] " : "";
  const timeSuffix = asOfNpt ? ` (till ${asOfNpt} NPT)` : "";

  let subject = `${prefix}MapLocate Daily Flying Hours (${report.startDate}${timeSuffix}) — ${FLEET_REG_LIST_TEXT}`;
  let heading = `${prefix}Daily Helicopter Flying Hours`;
  let subtitle = `Date: <strong>${escapeHtml(report.startDate)}</strong>${asOfNpt ? ` &middot; <strong>Till ${escapeHtml(asOfNpt)} NPT</strong>` : " (Nepal Time)"}`;

  if (periodKind === "weekly") {
    subject = `${prefix}MapLocate Weekly Flying Hours (${report.startDate} to ${report.endDate}) — ${FLEET_REG_LIST_TEXT}`;
    heading = `${prefix}Weekly Helicopter Flying Hours Summary`;
    subtitle = `Previous Week: <strong>${escapeHtml(report.startDate)} to ${escapeHtml(report.endDate)}</strong> (7 days, Nepal Time)`;
  } else if (periodKind === "monthly") {
    const label = options?.periodTitle || `${report.startDate} to ${report.endDate}`;
    subject = `${prefix}MapLocate Monthly Flying Hours (${label}) — ${FLEET_REG_LIST_TEXT}`;
    heading = `${prefix}Monthly Helicopter Flying Hours Summary — ${escapeHtml(label)}`;
    subtitle = `Period: <strong>${escapeHtml(report.startDate)} to ${escapeHtml(report.endDate)}</strong> (${report.daysCount} days, Nepal Time)`;
  } else if (periodKind === "range") {
    subject = `${prefix}MapLocate Flying Hours (${report.startDate} to ${report.endDate}) — ${FLEET_REG_LIST_TEXT}`;
    heading = `${prefix}Helicopter Flying Hours Summary`;
    subtitle = `Period: <strong>${escapeHtml(report.startDate)} to ${escapeHtml(report.endDate)}</strong> (${report.daysCount} days, Nepal Time)`;
  }

  const lines: string[] = [];
  lines.push(`${heading.replace(/<[^>]*>/g, "")} (${report.startDate}${report.daysCount > 1 ? ` to ${report.endDate}` : timeSuffix})`);
  lines.push("Airborne flying time only (excludes engine start & ground idle).");
  lines.push("");
  lines.push("AIRCRAFT FLYING HOURS:");
  for (const ac of report.aircraft) {
    lines.push(
      `- ${ac.aircraft}: ${ac.hhmmText} (${ac.decimalHours} hrs) | ${ac.flightCount} flight(s)`
    );
  }
  lines.push(
    `- Fleet Total: ${report.totalFleetHhmm} (${report.totalFleetDecimalHours} hrs)`
  );
  lines.push("");
  lines.push("PILOT FLYING HOURS:");
  if (report.pilots.length === 0) {
    lines.push(`- No airborne flights recorded for ${FLEET_REG_LIST_TEXT} in this period.`);
  } else {
    for (const p of report.pilots) {
      const splitParts: string[] = [];
      for (const reg of TARGET_AIRCRAFT) {
        const stat = p.byAircraft?.[reg];
        if (stat && stat.totalMs > 0) {
          splitParts.push(`${reg}: ${stat.hhmmText}`);
        }
      }
      const splitText = splitParts.length > 0 ? ` [${splitParts.join(", ")}]` : "";
      lines.push(
        `- ${p.pilot}: ${p.hhmmText} (${p.decimalHours} hrs) — ${p.flightCount} flight(s)${splitText}`
      );
    }
  }

  const allLegs = report.aircraft
    .flatMap((a) => a.legs)
    .sort((a, b) => a.takeoffMs - b.takeoffMs);
  const activeDays = report.dailyBreakdown.filter((d) => d.totalMs > 0);

  if (report.daysCount === 1 && allLegs.length > 0) {
    lines.push("");
    lines.push("FLIGHT LEGS (NPT):");
    for (const leg of allLegs) {
      lines.push(
        `- ${leg.aircraft} | ${leg.takeoffNpt} - ${leg.landingNpt} NPT (${leg.durationText} / ${leg.decimalHours} hrs) | Pilot: ${leg.pilot}`
      );
    }
  } else if (report.daysCount > 1 && activeDays.length > 0) {
    lines.push("");
    lines.push("DAILY BREAKDOWN (ACTIVE DAYS):");
    for (const day of activeDays) {
      const acLineParts = TARGET_AIRCRAFT.map(
        (reg) => `${reg}: ${day.byAircraft?.[reg]?.hhmmText || "0h 00m"}`
      ).join(", ");
      lines.push(
        `- ${day.nptDate}: ${day.hhmmText} (${acLineParts}, ${day.flightCount} flight(s))`
      );
    }
  }

  const aircraftCardsHtml = report.aircraft.map(renderAircraftCardHtml).join("");
  const emptyPilotCols = 2 + TARGET_AIRCRAFT.length;

  const pilotRowsHtml =
    report.pilots.length === 0
      ? `<tr><td colspan="${emptyPilotCols}" style="padding:12px;color:#5f6368;text-align:center;">No airborne flights recorded for ${escapeHtml(FLEET_REG_LIST_TEXT)} in this period.</td></tr>`
      : report.pilots.map(renderPilotRowHtml).join("");

  const breakdownHeaderCols = TARGET_AIRCRAFT.map(
    (reg) => `<th style="padding:8px 10px;">${escapeHtml(reg)}</th>`
  ).join("");
  const pilotHeaderCols = TARGET_AIRCRAFT.map(
    (reg) => `<th style="padding:9px 12px;">${escapeHtml(reg)}</th>`
  ).join("");

  let detailSectionHtml = "";
  if (report.daysCount === 1 && allLegs.length > 0) {
    const legRowsHtml = allLegs.map(renderLegRowHtml).join("");
    detailSectionHtml = `
      <h3 style="margin:22px 0 8px;font-size:14px;color:#202124;">Flight Legs Detail (NPT)</h3>
      <table style="width:100%;border-collapse:collapse;border:1px solid #dadce0;border-radius:8px;overflow:hidden;font-size:12.5px;">
        <thead>
          <tr style="background:#f1f3f4;text-align:left;color:#5f6368;">
            <th style="padding:8px 10px;">Aircraft</th>
            <th style="padding:8px 10px;">Takeoff &rarr; Landing</th>
            <th style="padding:8px 10px;">Pilot</th>
            <th style="padding:8px 10px;">Flying Time</th>
          </tr>
        </thead>
        <tbody>
          ${legRowsHtml}
        </tbody>
      </table>`;
  } else if (report.daysCount > 1 && activeDays.length > 0) {
    const dayRowsHtml = activeDays.map(renderDailyBreakdownRowHtml).join("");
    detailSectionHtml = `
      <h3 style="margin:22px 0 8px;font-size:14px;color:#202124;">Daily Flying Breakdown</h3>
      <table style="width:100%;border-collapse:collapse;border:1px solid #dadce0;border-radius:8px;overflow:hidden;font-size:12.5px;">
        <thead>
          <tr style="background:#f1f3f4;text-align:left;color:#5f6368;">
            <th style="padding:8px 10px;">Date (NPT)</th>
            ${breakdownHeaderCols}
            <th style="padding:8px 10px;">Day Total</th>
            <th style="padding:8px 10px;">Flights</th>
          </tr>
        </thead>
        <tbody>
          ${dayRowsHtml}
        </tbody>
      </table>`;
  }

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;padding:20px;background:#ffffff;border:1px solid #dadce0;border-radius:12px;">
      <h2 style="margin:0 0 4px;color:#202124;font-size:19px;">${heading}</h2>
      <p style="margin:0 0 16px;color:#5f6368;font-size:13px;">
        ${subtitle} &middot; Airborne flight time only (excludes engine start &amp; ground idle)
      </p>

      <div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:16px;">
        ${aircraftCardsHtml}
      </div>

      <div style="background:#e8f0fe;border-radius:8px;padding:10px 14px;margin-bottom:18px;font-size:13.5px;color:#174ea6;">
        <strong>Total Fleet Flying Time:</strong> ${escapeHtml(report.totalFleetHhmm)} (${escapeHtml(report.totalFleetDecimalHours)} hrs)
      </div>

      <h3 style="margin:0 0 8px;font-size:14px;color:#202124;">Pilot Flying Hours</h3>
      <table style="width:100%;border-collapse:collapse;border:1px solid #dadce0;border-radius:8px;overflow:hidden;font-size:13px;">
        <thead>
          <tr style="background:#f1f3f4;text-align:left;color:#5f6368;">
            <th style="padding:9px 12px;">Pilot</th>
            <th style="padding:9px 12px;">Total Flying</th>
            ${pilotHeaderCols}
          </tr>
        </thead>
        <tbody>
          ${pilotRowsHtml}
        </tbody>
      </table>

      ${detailSectionHtml}

      <p style="margin:18px 0 0;font-size:11.5px;color:#5f6368;">
        Sent to accounts with MapLocate Live Fleet access. Source: v2track telemetry.
      </p>
    </div>
  `;

  return { subject, text: lines.join("\n"), html };
}

export const onRequestGet: PagesFunction<ReportEnv> = async (context) => {
  const { request, env } = context;

  try {
    const authz = await authorizeReportActor(request, env);
    if (!authz.allowed) {
      return errorResponse(authz.error || "Unauthorized", authz.status);
    }

    const url = new URL(request.url);
    const todayNpt = getTodayNptDate();
    const singleDate = url.searchParams.get("date")?.trim();
    const startDate = url.searchParams.get("start")?.trim() || singleDate || todayNpt;
    const endDate = url.searchParams.get("end")?.trim() || singleDate || startDate;
    const shouldSync = url.searchParams.get("sync") === "1";

    const v2User = env.V2TRACK_USER?.trim();
    const v2Pw = env.V2TRACK_PW?.trim();
    const v2trackConfigured = Boolean(v2User && v2Pw);

    let syncResult = null;
    if (shouldSync && v2User && v2Pw) {
      const twoDaysAgo = shiftNptDate(todayNpt, -2);
      const syncFromDate = startDate > twoDaysAgo ? startDate : twoDaysAgo;
      const syncStartBounds = getNptDayUtcBounds(syncFromDate);
      syncResult = await pollAndSyncV2Track(env.DB, v2User, v2Pw, {
        force: true,
        sinceOverride: syncStartBounds.startIso,
        maxPagesPerServer: 8,
      });
    } else if (shouldSync) {
      await pruneExpiredTelemetry(env.DB);
    }

    const report = await loadFlightSummaryForRange(env.DB, startDate, endDate);
    const recipients = await loadFleetRecipients(env.DB);
    const reportKey = startDate === endDate ? startDate : `range:${startDate}:${endDate}`;
    const lastSent = await env.DB.prepare(
      "SELECT report_date, sent_at, recipients_count, failed_count, trigger_source, scheduled_sent_at FROM daily_flight_reports WHERE report_date = ?"
    )
      .bind(reportKey)
      .first<SentLogRow>();

    return jsonResponse({
      report,
      recipients,
      lastSent: lastSent || null,
      retentionInfo: getNptRetentionInfo(),
      emailConfigured: hasEmailProvider(env),
      v2trackConfigured,
      synced: syncResult,
    });
  } catch (error) {
    console.error("daily-flight-report GET error:", error);
    const msg = error instanceof Error ? error.message : "Failed to load flight report";
    return errorResponse(msg, 500);
  }
};

export const onRequestPost: PagesFunction<ReportEnv> = async (context) => {
  const { request, env } = context;

  try {
    const authz = await authorizeReportActor(request, env);
    if (!authz.allowed) {
      return errorResponse(authz.error || "Unauthorized", authz.status);
    }

    let body: {
      action?: "poll" | "cleanup" | "send" | "send-till-now" | "send-weekly" | "send-monthly" | "send-test";
      date?: string;
      startDate?: string;
      endDate?: string;
      force?: boolean;
      manual?: boolean;
      testEmail?: string;
    } = {};
    try {
      body = (await request.json()) as typeof body;
    } catch {
      body = {};
    }

    const action = body.action || "send";
    const todayNpt = getTodayNptDate();
    const force = Boolean(body.force);
    const v2User = env.V2TRACK_USER?.trim();
    const v2Pw = env.V2TRACK_PW?.trim();

    if (action === "cleanup") {
      const cleanup = await pruneExpiredTelemetry(env.DB);
      return jsonResponse({ success: true, cleanup, retentionInfo: getNptRetentionInfo() });
    }

    if (action === "poll") {
      if (!v2User || !v2Pw) {
        const cleanup = await pruneExpiredTelemetry(env.DB);
        return jsonResponse({ success: true, cleanup, note: "v2track credentials not configured" });
      }
      const targetDate = body.date?.trim() || todayNpt;
      const twoDaysAgo = shiftNptDate(todayNpt, -2);
      const syncFromDate = targetDate > twoDaysAgo ? targetDate : twoDaysAgo;
      const bounds = getNptDayUtcBounds(syncFromDate);
      const syncResult = await pollAndSyncV2Track(env.DB, v2User, v2Pw, {
        force: true,
        sinceOverride: bounds.startIso,
        maxPagesPerServer: 8,
      });
      return jsonResponse({ success: true, nptDate: targetDate, syncResult });
    }

    const validSendActions = ["send", "send-till-now", "send-weekly", "send-monthly", "send-test"];
    if (!validSendActions.includes(action)) {
      return errorResponse("Invalid action", 400);
    }

    // Resolve reporting period, DB idempotency key, and email title
    let startDate = body.startDate?.trim() || body.date?.trim() || todayNpt;
    let endDate = body.endDate?.trim() || body.date?.trim() || startDate;
    let periodKind: "daily" | "weekly" | "monthly" | "range" =
      startDate === endDate ? "daily" : "range";
    let periodTitle: string | undefined;
    let reportKey = startDate === endDate ? startDate : `range:${startDate}:${endDate}`;

    if (action === "send-till-now") {
      startDate = todayNpt;
      endDate = todayNpt;
      periodKind = "daily";
      reportKey = todayNpt;
    } else if (action === "send-weekly") {
      const week = getPreviousWeekRangeNpt();
      startDate = week.startDate;
      endDate = week.endDate;
      periodKind = "weekly";
      reportKey = week.weekKey;
    } else if (action === "send-monthly") {
      const month = getPreviousMonthRangeNpt();
      startDate = month.startDate;
      endDate = month.endDate;
      periodKind = "monthly";
      periodTitle = month.monthLabel;
      reportKey = month.monthKey;
    }

    const isManual = action === "send-till-now" || Boolean(body.manual);
    const triggerSource = isManual ? "manual" : "scheduled";

    const existing = await env.DB.prepare(
      "SELECT report_date, sent_at, recipients_count, failed_count, trigger_source, scheduled_sent_at FROM daily_flight_reports WHERE report_date = ?"
    )
      .bind(reportKey)
      .first<SentLogRow>();

    if ((action === "send" || action === "send-weekly" || action === "send-monthly") && !isManual && !force) {
      if (existing && existing.scheduled_sent_at && existing.recipients_count > 0) {
        return jsonResponse({
          success: true,
          alreadySent: true,
          reportKey,
          startDate,
          endDate,
          lastSent: existing,
        });
      }
    }

    if (!hasEmailProvider(env)) {
      return errorResponse(
        "No email provider configured (GMAIL_WEBHOOK_URL, BREVO_API_KEY, or RESEND_API_KEY)",
        400
      );
    }

    // Sync recent telemetry before computing (skip pruning on monthly read on Day 1)
    if (v2User && v2Pw && action !== "send-monthly") {
      const twoDaysAgo = shiftNptDate(todayNpt, -2);
      const syncFromDate = startDate > twoDaysAgo ? startDate : twoDaysAgo;
      const syncBounds = getNptDayUtcBounds(syncFromDate);
      await pollAndSyncV2Track(env.DB, v2User, v2Pw, {
        force: true,
        sinceOverride: syncBounds.startIso,
        maxPagesPerServer: 8,
        skipPrune: action === "send-till-now",
      });
    } else if (action !== "send-monthly") {
      await pruneExpiredTelemetry(env.DB);
    }

    const report = await loadFlightSummaryForRange(env.DB, startDate, endDate, {
      allowCachedSummaryFallback: action === "send-weekly",
    });
    const allFleetRecipients = await loadFleetRecipients(env.DB);

    let targets: { name: string; email: string }[] = [];
    if (action === "send-test") {
      const customEmail = body.testEmail?.trim() || authz.actorEmail;
      if (!customEmail || !customEmail.includes("@")) {
        return errorResponse("Provide a valid test email address", 400);
      }
      targets = [{ name: authz.actorName || customEmail, email: customEmail }];
    } else {
      targets = allFleetRecipients.map((r) => ({ name: r.name, email: r.email }));
    }

    if (targets.length === 0) {
      return errorResponse("No accounts currently have Live Fleet access with an email address", 400);
    }

    const asOfNpt =
      action === "send-till-now" || (isManual && startDate === todayNpt && endDate === todayNpt)
        ? formatNptTime(Date.now())
        : null;

    const emailContent = buildReportEmail(report, {
      isTest: action === "send-test",
      asOfNpt,
      periodKind,
      periodTitle,
    });

    let sentCount = 0;
    const failures: { email: string; error: string }[] = [];
    for (const recipient of targets) {
      const res = await sendEmail(env, {
        to: recipient.email,
        toName: recipient.name,
        subject: emailContent.subject,
        text: emailContent.text,
        html: emailContent.html,
      });
      if (res.sent) {
        sentCount += 1;
      } else {
        failures.push({
          email: recipient.email,
          error: res.errorDetail || "Delivery failed",
        });
      }
    }

    const sentAt = new Date().toISOString();
    const recordReport = action !== "send-test";
    const nextScheduledSentAt =
      triggerSource === "scheduled" && sentCount > 0
        ? sentAt
        : existing?.scheduled_sent_at || null;

    if (recordReport) {
      await env.DB.prepare(
        `INSERT OR REPLACE INTO daily_flight_reports
         (report_date, sent_at, recipients_count, failed_count, trigger_source, scheduled_sent_at, summary_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          reportKey,
          sentAt,
          sentCount,
          failures.length,
          triggerSource,
          nextScheduledSentAt,
          JSON.stringify(report)
        )
        .run();
    }

    return jsonResponse({
      success: sentCount > 0,
      action,
      periodKind,
      reportKey,
      startDate,
      endDate,
      asOfNpt,
      sentCount,
      failedCount: failures.length,
      failures,
      report,
      recipients: allFleetRecipients,
      retentionInfo: getNptRetentionInfo(),
      lastSent: recordReport
        ? {
            report_date: reportKey,
            sent_at: sentAt,
            recipients_count: sentCount,
            failed_count: failures.length,
            trigger_source: triggerSource,
            scheduled_sent_at: nextScheduledSentAt,
          }
        : null,
    });
  } catch (error) {
    console.error("daily-flight-report POST error:", error);
    const msg = error instanceof Error ? error.message : "Failed to process flight report";
    return errorResponse(msg, 500);
  }
};
