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

    const strikeId = parseInt(id, 10);
    const existing = await env.DB.prepare(
      "SELECT id, created_by_user_id FROM bird_strikes WHERE id = ?"
    )
      .bind(strikeId)
      .first<{ id: number; created_by_user_id: number | null }>();

    if (!existing) {
      return errorResponse("Bird strike not found", 404);
    }

    if (!existing.created_by_user_id || existing.created_by_user_id !== user.id) {
      return errorResponse("Only the person who logged this bird strike can delete it", 403);
    }

    await env.DB.prepare("DELETE FROM bird_strikes WHERE id = ?")
      .bind(strikeId)
      .run();

    return jsonResponse({ success: true });
  } catch (error) {
    console.error("delete-bird-strike error:", error);
    return errorResponse("Failed to delete bird strike", 500);
  }
};
