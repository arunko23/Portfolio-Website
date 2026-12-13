import { ensureAppTables, normalizeIsoTimestamp } from "./_shared/db";

interface Env {
  DB: D1Database;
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
  created_by_user_id: number | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string | null;
}

interface LogRow {
  id: number;
  submission_id: number;
  action: string;
  sector_name: string;
  pic: string;
  obstacle_risk: string;
  burnout_risk: string;
  animal_risk: string;
  security_risk: string;
  size_risk: string;
  remarks: string | null;
  image_url: string | null;
  logged_by_user_id: number | null;
  logged_by_name: string | null;
  logged_at: string;
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  const url = new URL(request.url);
  const locationId = url.searchParams.get("location_id");

  try {
    await ensureAppTables(env.DB);

    let query = `
      SELECT 
        s.id, 
        s.location_id,
        l.name as location_name,
        l.lat,
        l.lng,
        s.pic, 
        o.name as obstacle_risk, 
        b.name as burnout_risk, 
        a.name as animal_risk, 
        se.name as security_risk,
        si.name as size_risk,
        s.remarks, 
        s.image_url, 
        s.created_by_user_id,
        s.created_by_name,
        s.created_at,
        s.updated_at
      FROM submissions s
      JOIN locations l ON s.location_id = l.id
      JOIN risks o ON s.obstacle_risk_id = o.id
      JOIN risks b ON s.burnout_risk_id = b.id
      JOIN risks a ON s.animal_risk_id = a.id
      JOIN risks se ON s.security_risk_id = se.id
      JOIN risks si ON s.size_risk_id = si.id
    `;

    let stmt;
    if (locationId) {
      query += " WHERE s.location_id = ?";
      stmt = env.DB.prepare(query).bind(locationId);
    } else {
      stmt = env.DB.prepare(query);
    }

    const { results } = await stmt.all<SubmissionRow>();
    const submissions = results || [];

    const logsBySubId = new Map<number, LogRow[]>();
    if (submissions.length > 0) {
      let logsQuery = `
        SELECT id, submission_id, action, sector_name, pic,
               obstacle_risk, burnout_risk, animal_risk, security_risk, size_risk,
               remarks, image_url, logged_by_user_id, logged_by_name, logged_at
        FROM submission_logs
      `;
      let logStmt;
      if (locationId) {
        logsQuery += " WHERE submission_id IN (SELECT id FROM submissions WHERE location_id = ?)";
        logStmt = env.DB.prepare(logsQuery + " ORDER BY id ASC").bind(locationId);
      } else {
        logStmt = env.DB.prepare(logsQuery + " ORDER BY id ASC");
      }

      const { results: logResults } = await logStmt.all<LogRow>();
      for (const l of logResults || []) {
        const arr = logsBySubId.get(l.submission_id) || [];
        arr.push({
          ...l,
          logged_at: normalizeIsoTimestamp(l.logged_at) || l.logged_at,
        });
        logsBySubId.set(l.submission_id, arr);
      }
    }

    const enriched = submissions.map((s) => {
      const createdAtIso = normalizeIsoTimestamp(s.created_at) || s.created_at;
      const updatedAtIso = normalizeIsoTimestamp(s.updated_at);
      const existingLogs = logsBySubId.get(s.id);
      const logs =
        existingLogs && existingLogs.length > 0
          ? existingLogs
          : [
              {
                id: 0,
                submission_id: s.id,
                action: "created",
                sector_name: s.location_name,
                pic: s.pic,
                obstacle_risk: s.obstacle_risk,
                burnout_risk: s.burnout_risk,
                animal_risk: s.animal_risk,
                security_risk: s.security_risk,
                size_risk: s.size_risk,
                remarks: s.remarks,
                image_url: s.image_url,
                logged_by_user_id: s.created_by_user_id,
                logged_by_name: s.created_by_name,
                logged_at: createdAtIso,
              },
            ];

      return {
        ...s,
        created_at: createdAtIso,
        updated_at: updatedAtIso,
        logs,
      };
    });

    return new Response(JSON.stringify(enriched), {
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("submissions GET error:", error);
    return new Response(JSON.stringify({ error: "Failed to fetch submissions" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};
