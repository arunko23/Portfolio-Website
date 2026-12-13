import {
  AuthEnv,
  buildSessionCookie,
  createSession,
  errorResponse,
  hasAnyAuthorizer,
  hashSecret,
  jsonResponse,
  normalizeEmail,
  toPublicUser,
  UserRow,
} from "../_shared/auth";
import { ensureAppTables } from "../_shared/db";

export const onRequestPost: PagesFunction<AuthEnv> = async (context) => {
  const { request, env } = context;

  try {
    await ensureAppTables(env.DB);
    const body = (await request.json()) as {
      name?: string;
      email?: string;
      password?: string;
      security_question?: string;
      security_answer?: string;
      claim_authorizer?: boolean;
      authorizer_key?: string;
    };

    const name = String(body.name || "").trim();
    const email = normalizeEmail(body.email || "");
    const password = String(body.password || "");
    const securityQuestion = String(body.security_question || "").trim();
    const securityAnswer = String(body.security_answer || "").trim().toLowerCase();

    if (!name || !email || !email.includes("@")) {
      return errorResponse("Valid name and email are required", 400);
    }
    if (password.length < 6) {
      return errorResponse("Password must be at least 6 characters", 400);
    }
    if (!securityQuestion || !securityAnswer) {
      return errorResponse("Security question and answer are required for password recovery", 400);
    }

    const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ?")
      .bind(email)
      .first<{ id: number }>();
    if (existing) {
      return errorResponse("An account with this email already exists", 409);
    }

    const configuredAuthorizerEmail = env.AUTHORIZER_EMAIL
      ? normalizeEmail(env.AUTHORIZER_EMAIL)
      : "";
    const setupKey = env.AUTHORIZER_SETUP_KEY?.trim() || "";
    const authorizerExists = await hasAnyAuthorizer(env.DB);

    let role: "authorizer" | "user" = "user";
    let fleetAccess = 0;

    if (configuredAuthorizerEmail && email === configuredAuthorizerEmail) {
      role = "authorizer";
      fleetAccess = 1;
    } else if (!authorizerExists && body.claim_authorizer) {
      if (setupKey && String(body.authorizer_key || "").trim() !== setupKey) {
        return errorResponse("Invalid Authorizer setup key", 403);
      }
      role = "authorizer";
      fleetAccess = 1;
    }

    const pass = await hashSecret(password);
    const sec = await hashSecret(securityAnswer);
    const createdAt = new Date().toISOString();

    const inserted = await env.DB.prepare(
      `INSERT INTO users (
        name, email, password_hash, password_salt, role, fleet_access, fleet_requested,
        security_question, security_answer_hash, security_answer_salt, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
      RETURNING *`
    )
      .bind(
        name,
        email,
        pass.hash,
        pass.salt,
        role,
        fleetAccess,
        securityQuestion,
        sec.hash,
        sec.salt,
        createdAt
      )
      .first<UserRow>();

    if (!inserted) {
      return errorResponse("Failed to create account", 500);
    }

    const token = await createSession(env.DB, inserted.id);
    const cookie = buildSessionCookie(token, request.url);

    return jsonResponse(
      { success: true, user: toPublicUser(inserted) },
      201,
      { "Set-Cookie": cookie }
    );
  } catch (error) {
    console.error("register error:", error);
    return errorResponse("Failed to register account", 500);
  }
};
