import { AuthEnv } from "./auth";
import { RangeFlightReportData, TARGET_AIRCRAFT } from "./v2track";

export interface DriveArchiveSaveResult {
  ok: boolean;
  month: string;
  folderUrl?: string;
  jsonUrl?: string;
  csvUrl?: string;
  error?: string;
}

export interface DriveArchiveLoadResult {
  ok: boolean;
  month: string;
  notFound?: boolean;
  summary?: RangeFlightReportData;
  error?: string;
}

export interface DriveArchiveListResult {
  ok: boolean;
  folderUrl?: string;
  files?: Array<{ name: string; url: string; updated?: string }>;
  error?: string;
}

export function resolveDriveWebhookUrl(env: AuthEnv): string | null {
  return env.DRIVE_WEBHOOK_URL?.trim() || env.GMAIL_WEBHOOK_URL?.trim() || null;
}

function csvCell(val: string | number | null | undefined): string {
  const s = String(val ?? "");
  if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.split('"').join('""')}"`;
  }
  return s;
}

function csvRow(cells: Array<string | number | null | undefined>): string {
  return cells.map(csvCell).join(",");
}

/**
 * Formats any daily, weekly, monthly, or custom-range flight report into an Excel/Sheets-ready CSV.
 */
export function buildReportCsv(report: RangeFlightReportData): string {
  const lines: string[] = [];

  lines.push(csvRow(["MapLocate Helicopter Flying Hours Report", report.startDate, report.endDate]));
  lines.push(csvRow(["Timezone", "Nepal Time (UTC+05:45)", "Airborne flight time only (excludes engine start & ground idle)"]));
  lines.push("");

  lines.push("AIRCRAFT SUMMARY");
  lines.push(csvRow(["Aircraft", "Flying Time", "Decimal Hours", "Flights"]));
  for (const ac of report.aircraft || []) {
    lines.push(csvRow([ac.aircraft, ac.hhmmText, ac.decimalHours, ac.flightCount]));
  }
  lines.push(csvRow(["FLEET TOTAL", report.totalFleetHhmm, report.totalFleetDecimalHours, ""]));
  lines.push("");

  lines.push("PILOT FLYING HOURS");
  lines.push(csvRow(["Pilot", "Total Flying", "Decimal Hours", ...TARGET_AIRCRAFT, "Flights"]));
  for (const p of report.pilots || []) {
    lines.push(
      csvRow([
        p.pilot,
        p.hhmmText,
        p.decimalHours,
        ...TARGET_AIRCRAFT.map((reg) => p.byAircraft?.[reg]?.hhmmText || "0h 00m"),
        p.flightCount,
      ])
    );
  }
  lines.push("");

  lines.push("DAILY BREAKDOWN");
  lines.push(csvRow(["Date (NPT)", ...TARGET_AIRCRAFT, "Day Total", "Decimal Hours", "Flights", "Source"]));
  for (const day of report.dailyBreakdown || []) {
    lines.push(
      csvRow([
        day.nptDate,
        ...TARGET_AIRCRAFT.map((reg) => day.byAircraft?.[reg]?.hhmmText || "0h 00m"),
        day.hhmmText,
        day.decimalHours,
        day.flightCount,
        day.source,
      ])
    );
  }
  lines.push("");

  const allLegs = (report.aircraft || [])
    .flatMap((a) => a.legs || [])
    .sort((a, b) => a.takeoffMs - b.takeoffMs);
  lines.push("FLIGHT LEGS DETAIL");
  lines.push(
    csvRow([
      "Date (NPT)",
      "Aircraft",
      "Trip ID",
      "Takeoff (NPT)",
      "Landing (NPT)",
      "Pilot",
      "Flying Time",
      "Decimal Hours",
      "Method",
    ])
  );
  for (const leg of allLegs) {
    lines.push(
      csvRow([
        leg.nptDate,
        leg.aircraft,
        leg.tripId || "",
        leg.takeoffNpt,
        leg.landingNpt,
        leg.pilot,
        leg.durationText,
        leg.decimalHours,
        leg.method,
      ])
    );
  }

  return lines.join("\r\n");
}

function cleanHtmlError(raw: string): string {
  return String(raw || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function callAppsScriptPost(
  webhookUrl: string,
  payload: Record<string, unknown>
): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }> {
  try {
    const initialRes = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 (compatible; MapLocate/1.0)",
      },
      body: JSON.stringify(payload),
      redirect: "manual",
    });

    let bodyText = "";
    let status = initialRes.status;
    let trace = `POST=${initialRes.status}`;

    if (initialRes.status >= 300 && initialRes.status < 400) {
      const location = initialRes.headers.get("Location") || "";
      if (location.includes("accounts.google.com")) {
        return {
          ok: false,
          error: "Apps Script redirected to Google Sign-In. Deploy as Web App with access 'Anyone'.",
        };
      }
      if (location) {
        try {
          trace += `->${new URL(location).hostname}`;
        } catch {
          trace += "->redirect";
        }
        const followRes = await fetch(location, {
          method: "GET",
          headers: { "User-Agent": "Mozilla/5.0 (compatible; MapLocate/1.0)" },
        });
        status = followRes.status;
        trace += `(${status})`;
        bodyText = await followRes.text();
      }
    } else {
      bodyText = await initialRes.text();
    }

    if (status < 200 || status >= 300) {
      const clean = cleanHtmlError(bodyText);
      return { ok: false, error: `Apps Script [${trace}]: ${clean.slice(0, 220)}` };
    }

    try {
      const parsed = JSON.parse(bodyText) as Record<string, unknown>;
      if (parsed && parsed.ok === true) {
        return { ok: true, data: parsed };
      }
      return {
        ok: false,
        data: parsed,
        error: String(parsed?.error || "Apps Script did not confirm Drive save (deploy New version of Code.gs)"),
      };
    } catch {
      const clean = cleanHtmlError(bodyText);
      return {
        ok: false,
        error: `Apps Script returned HTML instead of JSON [${trace}]: ${clean.slice(0, 220) || "Check Manage deployments -> New version"}`,
      };
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function callAppsScriptGet(
  webhookUrl: string,
  params: Record<string, string>
): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }> {
  try {
    const url = new URL(webhookUrl);
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, v);
    }
    const res = await fetch(url.toString(), {
      method: "GET",
      headers: { "User-Agent": "Mozilla/5.0 (compatible; MapLocate/1.0)" },
      redirect: "follow",
    });
    const text = await res.text();
    if (!res.ok) {
      const clean = cleanHtmlError(text);
      return { ok: false, error: `Apps Script GET HTTP ${res.status}: ${clean.slice(0, 200)}` };
    }
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      return { ok: parsed?.ok === true, data: parsed, error: parsed?.error ? String(parsed.error) : undefined };
    } catch {
      const clean = cleanHtmlError(text);
      return {
        ok: false,
        error: `Apps Script GET returned HTML instead of JSON: ${clean.slice(0, 200)}`,
      };
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function saveMonthArchiveToDrive(
  env: AuthEnv,
  monthYm: string,
  report: RangeFlightReportData
): Promise<DriveArchiveSaveResult> {
  const webhookUrl = resolveDriveWebhookUrl(env);
  if (!webhookUrl) {
    return {
      ok: false,
      month: monthYm,
      error: "DRIVE_WEBHOOK_URL (or updated GMAIL_WEBHOOK_URL) is not configured",
    };
  }

  const csvContent = buildReportCsv(report);
  const jsonContent = JSON.stringify(report);

  const res = await callAppsScriptPost(webhookUrl, {
    action: "save_archive",
    month: monthYm,
    jsonContent,
    csvContent,
  });

  if (!res.ok) {
    return { ok: false, month: monthYm, error: res.error };
  }

  return {
    ok: true,
    month: monthYm,
    folderUrl: res.data?.folderUrl ? String(res.data.folderUrl) : undefined,
    jsonUrl: res.data?.jsonUrl ? String(res.data.jsonUrl) : undefined,
    csvUrl: res.data?.csvUrl ? String(res.data.csvUrl) : undefined,
  };
}

export async function loadMonthArchiveFromDrive(
  env: AuthEnv,
  monthYm: string
): Promise<DriveArchiveLoadResult> {
  const webhookUrl = resolveDriveWebhookUrl(env);
  if (!webhookUrl) {
    return { ok: false, month: monthYm, error: "Drive webhook URL not configured" };
  }

  const res = await callAppsScriptGet(webhookUrl, {
    action: "load_archive",
    month: monthYm,
  });

  if (res.data?.notFound) {
    return { ok: false, month: monthYm, notFound: true };
  }

  if (!res.ok || !res.data?.summary) {
    return { ok: false, month: monthYm, error: res.error || "Archive not available" };
  }

  return {
    ok: true,
    month: monthYm,
    summary: res.data.summary as RangeFlightReportData,
  };
}

export async function listDriveArchives(env: AuthEnv): Promise<DriveArchiveListResult> {
  const webhookUrl = resolveDriveWebhookUrl(env);
  if (!webhookUrl) {
    return { ok: false, error: "Drive webhook URL not configured" };
  }

  const res = await callAppsScriptGet(webhookUrl, { action: "list_archives" });
  if (!res.ok) {
    return { ok: false, error: res.error || "Failed to list Drive archives" };
  }

  return {
    ok: true,
    folderUrl: res.data?.folderUrl ? String(res.data.folderUrl) : undefined,
    files: Array.isArray(res.data?.files)
      ? (res.data.files as Array<{ name: string; url: string; updated?: string }>)
      : [],
  };
}
