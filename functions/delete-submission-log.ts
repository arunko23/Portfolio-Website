import { AuthEnv, errorResponse, getSessionUser, jsonResponse } from "./_shared/auth";
import { ensureAppTables, normalizeIsoTimestamp } from "./_shared/db";

interface Env extends AuthEnv {
  DB: D1Database;
}

interface LogEntryRow {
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
  logged_at: string;
}

export const onRequestDelete: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  const url = new URL(request.url);
  const idParam = url.searchParams.get("id");
  const logId = idParam ? parseInt(idParam, 10) : NaN;

  if (isNaN(logId)) {
    return errorResponse("Missing or invalid log id", 400);
  }

  try {
    await ensureAppTables(env.DB);
    const user = await getSessionUser(request, env);
    if (!user) {
      return errorResponse("Login required", 401);
    }

    const existing = await env.DB.prepare(
      "SELECT id, submission_id, action, logged_by_user_id FROM submission_logs WHERE id = ?"
    )
      .bind(logId)
      .first<{ id: number; submission_id: number; action: string; logged_by_user_id: number | null }>();

    if (!existing) {
      return errorResponse("Log entry not found", 404);
    }
    if (existing.action !== "updated") {
      return errorResponse("Only update log entries can be deleted here", 400);
    }
    if (!existing.logged_by_user_id || Number(existing.logged_by_user_id) !== Number(user.id)) {
      return errorResponse("Only the person who posted this update can delete it", 403);
    }

    await env.DB.prepare("DELETE FROM submission_logs WHERE id = ?")
      .bind(logId)
      .run();

    // Restore parent submission to the new latest remaining log entry
    const latestRemaining = await env.DB.prepare(
      `SELECT id, submission_id, action, sector_name, pic,
              obstacle_risk, burnout_risk, animal_risk, security_risk, size_risk,
              remarks, image_url, logged_by_user_id, logged_at
       FROM submission_logs
       WHERE submission_id = ?
       ORDER BY id DESC
       LIMIT 1`
    )
      .bind(existing.submission_id)
      .first<LogEntryRow>();

    if (latestRemaining) {
      const { results: riskRows } = await env.DB.prepare("SELECT id, name FROM risks")
        .all<{ id: number; name: string }>();
      const riskIdByName = new Map<string, number>();
      for (const r of riskRows || []) {
        riskIdByName.set(String(r.name).toLowerCase(), r.id);
      }
      const rid = (name: string) => riskIdByName.get(String(name || "").toLowerCase()) || 1;

      const parentSub = await env.DB.prepare(
        "SELECT location_id FROM submissions WHERE id = ?"
      )
        .bind(existing.submission_id)
        .first<{ location_id: number }>();

      const newUpdatedAt =
        latestRemaining.action === "updated"
          ? normalizeIsoTimestamp(latestRemaining.logged_at) || latestRemaining.logged_at
          : null;

      const syncStatements: D1PreparedStatement[] = [
        env.DB.prepare(
          `UPDATE submissions
           SET pic = ?, obstacle_risk_id = ?, burnout_risk_id = ?, animal_risk_id = ?,
               security_risk_id = ?, size_risk_id = ?, remarks = ?, image_url = ?, updated_at = ?
           WHERE id = ?`
        ).bind(
          latestRemaining.pic,
          rid(latestRemaining.obstacle_risk),
          rid(latestRemaining.burnout_risk),
          rid(latestRemaining.animal_risk),
          rid(latestRemaining.security_risk),
          rid(latestRemaining.size_risk),
          latestRemaining.remarks || null,
          latestRemaining.image_url || null,
          newUpdatedAt,
          existing.submission_id
        ),
      ];

      if (parentSub) {
        syncStatements.push(
          env.DB.prepare("UPDATE locations SET name = ? WHERE id = ?").bind(
            latestRemaining.sector_name,
            parentSub.location_id
          )
        );
      }

      await env.DB.batch(syncStatements);
    }

    return jsonResponse({
      success: true,
      submission_id: existing.submission_id,
      reverted_to_log_id: latestRemaining?.id || null,
    });
  } catch (error) {
    console.error("delete-submission-log error:", error);
    return errorResponse("Failed to delete update log", 500);
  }
};
