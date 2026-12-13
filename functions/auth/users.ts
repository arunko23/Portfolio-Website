import {
  AuthEnv,
  errorResponse,
  generateSixDigitCode,
  getSessionUser,
  jsonResponse,
} from "../_shared/auth";

const RESET_CODE_TTL_MS = 30 * 60 * 1000; // 30 minutes

export const onRequestGet: PagesFunction<AuthEnv> = async (context) => {
  const { request, env } = context;

  try {
    const actor = await getSessionUser(request, env);
    if (!actor) {
      return errorResponse("Authentication required", 401);
    }
    if (actor.role !== "authorizer") {
      return errorResponse("Only the Authorizer can manage user access", 403);
    }

    const { results } = await env.DB.prepare(
      `SELECT id, name, email, role, fleet_access, fleet_requested, reset_requested, reset_token_expires_at, created_at
       FROM users
       ORDER BY fleet_requested DESC, reset_requested DESC, created_at DESC`
    ).all();

    return jsonResponse({ users: results || [] });
  } catch (error) {
    console.error("auth/users GET error:", error);
    return errorResponse("Failed to load users", 500);
  }
};

export const onRequestPost: PagesFunction<AuthEnv> = async (context) => {
  const { request, env } = context;

  try {
    const actor = await getSessionUser(request, env);
    if (!actor) {
      return errorResponse("Authentication required", 401);
    }
    if (actor.role !== "authorizer") {
      return errorResponse("Only the Authorizer can perform this action", 403);
    }

    const body = (await request.json()) as {
      action?: "set-fleet-access" | "generate-reset-code";
      user_id?: number;
      fleet_access?: boolean | number;
    };

    const userId = Number(body.user_id);
    if (!Number.isInteger(userId) || userId <= 0) {
      return errorResponse("Invalid user_id", 400);
    }

    const target = await env.DB.prepare("SELECT id, role FROM users WHERE id = ?")
      .bind(userId)
      .first<{ id: number; role: string }>();
    if (!target) {
      return errorResponse("User not found", 404);
    }

    if (body.action === "set-fleet-access") {
      const grant = body.fleet_access === true || body.fleet_access === 1 ? 1 : 0;
      if (target.role === "authorizer" && grant === 0) {
        return errorResponse("Cannot revoke fleet access from the Authorizer", 400);
      }

      await env.DB.prepare(
        "UPDATE users SET fleet_access = ?, fleet_requested = 0 WHERE id = ?"
      )
        .bind(grant, userId)
        .run();

      return jsonResponse({ success: true, user_id: userId, fleet_access: grant === 1 });
    }

    if (body.action === "generate-reset-code") {
      const code = generateSixDigitCode();
      const expiresAt = new Date(Date.now() + RESET_CODE_TTL_MS).toISOString();

      await env.DB.prepare(
        "UPDATE users SET reset_token = ?, reset_token_expires_at = ?, reset_requested = 0 WHERE id = ?"
      )
        .bind(code, expiresAt, userId)
        .run();

      return jsonResponse({
        success: true,
        user_id: userId,
        reset_code: code,
        expires_at: expiresAt,
      });
    }

    return errorResponse("Unknown action", 400);
  } catch (error) {
    console.error("auth/users POST error:", error);
    return errorResponse("Failed to update user", 500);
  }
};
