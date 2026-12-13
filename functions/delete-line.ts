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

    const lineId = parseInt(id, 10);
    const existing = await env.DB.prepare(
      "SELECT id, created_by_user_id FROM ht_lines WHERE id = ?"
    )
      .bind(lineId)
      .first<{ id: number; created_by_user_id: number | null }>();

    if (!existing) {
      return errorResponse("Line not found", 404);
    }

    if (existing.created_by_user_id !== user.id && user.role !== "authorizer") {
      return errorResponse("Only the person who logged this line can delete it", 403);
    }

    await env.DB.prepare("DELETE FROM ht_lines WHERE id = ?").bind(lineId).run();

    return jsonResponse({ success: true });
  } catch (error) {
    console.error("delete-line error:", error);
    return errorResponse("Failed to delete line", 500);
  }
};
