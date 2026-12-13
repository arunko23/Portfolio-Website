import {
  AuthEnv,
  getSessionUser,
  jsonResponse,
  toPublicUser,
} from "../_shared/auth";
import { ensureAppTables } from "../_shared/db";

export const onRequestGet: PagesFunction<AuthEnv> = async (context) => {
  const { request, env } = context;
  try {
    await ensureAppTables(env.DB);
    const user = await getSessionUser(request, env);

    return jsonResponse({
      user: user ? toPublicUser(user) : null,
      googleConfigured: Boolean(
        env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim()
      ),
    });
  } catch (error) {
    console.error("auth/me error:", error);
    return jsonResponse({ user: null, error: "Auth check failed" }, 500);
  }
};
