import {
  AuthEnv,
  errorResponse,
  generateSixDigitCode,
  getSessionUser,
  isDeveloperAuthorized,
  jsonResponse,
} from "../_shared/auth";
import { ensureAppTables } from "../_shared/db";

const RESET_CODE_TTL_MS = 30 * 60 * 1000; // 30 minutes

async function authorizeFleetAdmin(request: Request, env: AuthEnv): Promise<{
  allowed: boolean;
  isDeveloper: boolean;
  isApprover: boolean;
  status: number;
  error?: string;
}> {
  await ensureAppTables(env.DB);
  const devAuth = isDeveloperAuthorized(request, env);
  if (devAuth) {
    return { allowed: true, isDeveloper: true, isApprover: false, status: 200 };
  }

  const actor = await getSessionUser(request, env);
  if (!actor) {
    return { allowed: false, isDeveloper: false, isApprover: false, status: 401, error: "Sign in as Approver or enter Developer Key" };
  }
  if (actor.role !== "authorizer") {
    return { allowed: false, isDeveloper: false, isApprover: false, status: 403, error: "Only the Fleet Approver or Developer can manage fleet access" };
  }
  return { allowed: true, isDeveloper: false, isApprover: true, status: 200 };
}

export const onRequestGet: PagesFunction<AuthEnv> = async (context) => {
  const { request, env } = context;

  try {
    const authz = await authorizeFleetAdmin(request, env);
    if (!authz.allowed) {
      return errorResponse(authz.error || "Unauthorized", authz.status, {
        hasDeveloperKeyConfigured: Boolean(env.DEVELOPER_ADMIN_KEY?.trim()),
      });
    }

    const { results } = await env.DB.prepare(
      `SELECT id, name, email, role, fleet_access, fleet_requested, reset_requested, reset_token_expires_at, created_at
       FROM users
       ORDER BY (CASE WHEN role = 'authorizer' THEN 0 ELSE 1 END), fleet_requested DESC, reset_requested DESC, created_at DESC`
    ).all();

    return jsonResponse({
      users: results || [],
      isDeveloper: authz.isDeveloper,
      isApprover: authz.isApprover,
      hasDeveloperKeyConfigured: Boolean(env.DEVELOPER_ADMIN_KEY?.trim()),
    });
  } catch (error) {
    console.error("auth/users GET error:", error);
    return errorResponse("Failed to load users", 500);
  }
};

export const onRequestPost: PagesFunction<AuthEnv> = async (context) => {
  const { request, env } = context;

  try {
    const authz = await authorizeFleetAdmin(request, env);
    if (!authz.allowed) {
      return errorResponse(authz.error || "Unauthorized", authz.status);
    }

    const body = (await request.json()) as {
      action?: "set-fleet-access" | "set-approver" | "generate-reset-code";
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
        return errorResponse("Cannot revoke fleet access from the active Approver", 400);
      }

      await env.DB.prepare(
        "UPDATE users SET fleet_access = ?, fleet_requested = 0 WHERE id = ?"
      )
        .bind(grant, userId)
        .run();

      return jsonResponse({ success: true, user_id: userId, fleet_access: grant === 1 });
    }

    if (body.action === "set-approver") {
      // Transfer Approver (authorizer) role to the chosen user and ensure they have fleet_access
      await env.DB.batch([
        env.DB.prepare("UPDATE users SET role = 'user' WHERE role = 'authorizer'"),
        env.DB.prepare(
          "UPDATE users SET role = 'authorizer', fleet_access = 1, fleet_requested = 0 WHERE id = ?"
        ).bind(userId),
      ]);

      return jsonResponse({ success: true, approver_user_id: userId });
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
