import {
  AuthEnv,
  buildSessionCookie,
  createSession,
  errorResponse,
  jsonResponse,
  normalizeEmail,
  toPublicUser,
  UserRow,
  verifySecret,
} from "../_shared/auth";
import { ensureAppTables } from "../_shared/db";

export const onRequestPost: PagesFunction<AuthEnv> = async (context) => {
  const { request, env } = context;

  try {
    await ensureAppTables(env.DB);
    const body = (await request.json()) as {
      email?: string;
      password?: string;
    };

    const email = normalizeEmail(body.email || "");
    const password = String(body.password || "");

    if (!email || !password) {
      return errorResponse("Email and password are required", 400);
    }

    const user = await env.DB.prepare("SELECT * FROM users WHERE email = ?")
      .bind(email)
      .first<UserRow>();

    if (!user) {
      return errorResponse("Invalid email or password", 401);
    }

    const valid = await verifySecret(password, user.password_hash, user.password_salt);
    if (!valid) {
      return errorResponse("Invalid email or password", 401);
    }

    // Apply AUTHORIZER_EMAIL auto-promotion if configured
    const configuredAuthorizerEmail = env.AUTHORIZER_EMAIL
      ? normalizeEmail(env.AUTHORIZER_EMAIL)
      : "";
    if (configuredAuthorizerEmail && user.email === configuredAuthorizerEmail && (user.role !== "authorizer" || user.fleet_access !== 1)) {
      await env.DB.prepare(
        "UPDATE users SET role = 'authorizer', fleet_access = 1, fleet_requested = 0 WHERE id = ?"
      )
        .bind(user.id)
        .run();
      user.role = "authorizer";
      user.fleet_access = 1;
      user.fleet_requested = 0;
    }

    const token = await createSession(env.DB, user.id);
    const cookie = buildSessionCookie(token, request.url);

    return jsonResponse(
      { success: true, user: toPublicUser(user) },
      200,
      { "Set-Cookie": cookie }
    );
  } catch (error) {
    console.error("login error:", error);
    return errorResponse("Login failed", 500);
  }
};
