import { AuthEnv, errorResponse, getSessionUser, jsonResponse } from "./_shared/auth";
import { ensureAppTables } from "./_shared/db";

interface Env extends AuthEnv {
  DB: D1Database;
}

export const onRequestDelete: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  const url = new URL(request.url);
  const id = url.searchParams.get("id");

  if (!id || isNaN(parseInt(id, 10))) {
    return errorResponse("Missing or invalid id", 400);
  }

  try {
    await ensureAppTables(env.DB);
    const user = await getSessionUser(request, env);
    if (!user) {
      return errorResponse("Login required", 401);
    }

    const submissionId = parseInt(id, 10);
    const existing = await env.DB.prepare(
      "SELECT id, created_by_user_id FROM submissions WHERE id = ?"
    )
      .bind(submissionId)
      .first<{ id: number; created_by_user_id: number | null }>();

    if (!existing) {
      return errorResponse("Submission not found", 404);
    }

    if (!existing.created_by_user_id || existing.created_by_user_id !== user.id) {
      return errorResponse("Only the person who logged this hazard can delete it", 403);
    }

    await env.DB.prepare("DELETE FROM submission_logs WHERE submission_id = ?")
      .bind(submissionId)
      .run();
    await env.DB.prepare("DELETE FROM submissions WHERE id = ?")
      .bind(submissionId)
      .run();
    await env.DB.prepare(
      "DELETE FROM locations WHERE id NOT IN (SELECT location_id FROM submissions)"
    ).run();

    return jsonResponse({ success: true });
  } catch (error) {
    console.error("delete-submission error:", error);
    return errorResponse("Failed to delete submission", 500);
  }
};
