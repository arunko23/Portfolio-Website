import {
  AuthEnv,
  errorResponse,
  generateSixDigitCode,
  getSessionUser,
  isDeveloperAuthorized,
  jsonResponse,
  normalizeEmail,
} from "../_shared/auth";
import { ensureAppTables } from "../_shared/db";

const RESET_CODE_TTL_MS = 30 * 60 * 1000; // 30 minutes

async function authorizeFleetAdmin(request: Request, env: AuthEnv): Promise<{
  allowed: boolean;
  isDeveloper: boolean;
  isApprover: boolean;
  actorId: number | null;
  status: number;
  error?: string;
}> {
  await ensureAppTables(env.DB);
  const devAuth = isDeveloperAuthorized(request, env);
  if (devAuth) {
    return { allowed: true, isDeveloper: true, isApprover: false, actorId: null, status: 200 };
  }

  const actor = await getSessionUser(request, env);
  if (!actor) {
    return { allowed: false, isDeveloper: false, isApprover: false, actorId: null, status: 401, error: "Sign in as an Approver or enter Developer Key" };
  }
  if (actor.role !== "authorizer") {
    return { allowed: false, isDeveloper: false, isApprover: false, actorId: actor.id, status: 403, error: "Only a Fleet Approver or Developer can manage fleet access" };
  }
  return { allowed: true, isDeveloper: false, isApprover: true, actorId: actor.id, status: 200 };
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

    const configuredAuthEmail = env.AUTHORIZER_EMAIL ? normalizeEmail(env.AUTHORIZER_EMAIL) : "";
    const { results } = await env.DB.prepare(
      `SELECT id, name, email, role, fleet_access, fleet_requested, reset_requested, reset_token_expires_at, created_at
       FROM users
       ORDER BY (CASE WHEN role = 'authorizer' THEN 0 ELSE 1 END), fleet_requested DESC, reset_requested DESC, created_at DESC`
    ).all<{
      id: number;
      name: string;
      email: string;
      role: string;
      fleet_access: number;
      fleet_requested: number;
      reset_requested: number;
      reset_token_expires_at: string | null;
      created_at: string;
    }>();

    const users = (results || []).map((u) => ({
      ...u,
      is_primary_approver: Boolean(configuredAuthEmail && normalizeEmail(u.email) === configuredAuthEmail),
    }));

    return jsonResponse({
      users,
      currentUserId: authz.actorId,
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
      is_approver?: boolean | number;
    };

    const userId = Number(body.user_id);
    if (!Number.isInteger(userId) || userId <= 0) {
      return errorResponse("Invalid user_id", 400);
    }

    const target = await env.DB.prepare("SELECT id, email, role FROM users WHERE id = ?")
      .bind(userId)
      .first<{ id: number; email: string; role: string }>();
    if (!target) {
      return errorResponse("User not found", 404);
    }

    if (body.action === "set-fleet-access") {
      const grant = body.fleet_access === true || body.fleet_access === 1 ? 1 : 0;
      if (target.role === "authorizer" && grant === 0) {
        return errorResponse("Cannot revoke fleet access from an Approver. Remove Approver access first.", 400);
      }

      await env.DB.prepare(
        "UPDATE users SET fleet_access = ?, fleet_requested = 0 WHERE id = ?"
      )
        .bind(grant, userId)
        .run();

      return jsonResponse({ success: true, user_id: userId, fleet_access: grant === 1 });
    }

    if (body.action === "set-approver") {
      const grant = body.is_approver === undefined ? true : (body.is_approver === true || body.is_approver === 1);
      const configuredAuthEmail = env.AUTHORIZER_EMAIL ? normalizeEmail(env.AUTHORIZER_EMAIL) : "";

      if (grant) {
        // Grant Approver (authorizer) role to this user without removing existing Approvers
        await env.DB.prepare(
          "UPDATE users SET role = 'authorizer', fleet_access = 1, fleet_requested = 0 WHERE id = ?"
        )
          .bind(userId)
          .run();

        return jsonResponse({
          success: true,
          user_id: userId,
          approver_user_id: userId,
          role: "authorizer",
          is_approver: true,
        });
      }

      if (configuredAuthEmail && normalizeEmail(target.email) === configuredAuthEmail) {
        return errorResponse("Cannot remove Approver access from the primary AUTHORIZER_EMAIL account.", 400);
      }

      if (target.role === "authorizer" && !authz.isDeveloper) {
        const countRow = await env.DB.prepare(
          "SELECT COUNT(*) as cnt FROM users WHERE role = 'authorizer'"
        ).first<{ cnt: number }>();
        if (Number(countRow?.cnt || 0) <= 1) {
          return errorResponse("At least one Approver must remain active.", 400);
        }
      }

      await env.DB.prepare("UPDATE users SET role = 'user' WHERE id = ?")
        .bind(userId)
        .run();

      return jsonResponse({
        success: true,
        user_id: userId,
        role: "user",
        is_approver: false,
      });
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
