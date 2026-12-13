import {
  AuthEnv,
  buildClearSessionCookie,
  extractSessionToken,
  jsonResponse,
} from "../_shared/auth";
import { ensureAppTables } from "../_shared/db";

export const onRequestPost: PagesFunction<AuthEnv> = async (context) => {
  const { request, env } = context;

  try {
    await ensureAppTables(env.DB);
    const token = extractSessionToken(request);
    if (token) {
      await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
    }
  } catch (error) {
    console.error("logout error:", error);
  }

  return jsonResponse(
    { success: true },
    200,
    { "Set-Cookie": buildClearSessionCookie(request.url) }
  );
};
