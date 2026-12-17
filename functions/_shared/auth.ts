import { ensureAppTables } from "./db";

export interface AuthEnv {
  DB: D1Database;
  AUTHORIZER_EMAIL?: string;
  AUTHORIZER_SETUP_KEY?: string;
  DEVELOPER_ADMIN_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GMAIL_WEBHOOK_URL?: string;
  DRIVE_WEBHOOK_URL?: string;
  BREVO_API_KEY?: string;
  BREVO_FROM_EMAIL?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
}

export interface UserRow {
  id: number;
  name: string;
  email: string;
  google_sub?: string | null;
  password_hash: string;
  password_salt: string;
  role: "authorizer" | "user";
  fleet_access: number;
  fleet_requested: number;
  security_question: string | null;
  security_answer_hash: string | null;
  security_answer_salt: string | null;
  reset_token: string | null;
  reset_token_expires_at: string | null;
  reset_requested: number;
  created_at: string;
}

export interface PublicUser {
  id: number;
  name: string;
  email: string;
  role: "authorizer" | "user";
  fleet_access: boolean;
  fleet_requested: boolean;
  created_at: string;
}

export const SESSION_COOKIE_NAME = "maplocate_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const PBKDF2_ITERATIONS = 100_000;

export function jsonResponse(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    ...extraHeaders,
  };
  return new Response(JSON.stringify(data), { status, headers });
}

export function errorResponse(error: string, status = 400, extra?: Record<string, unknown>): Response {
  return jsonResponse({ error, ...(extra || {}) }, status);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function hashSecret(secret: string, existingSaltHex?: string): Promise<{ hash: string; salt: string }> {
  const saltBytes = existingSaltHex
    ? hexToBytes(existingSaltHex)
    : crypto.getRandomValues(new Uint8Array(16));
  const salt = existingSaltHex || bytesToHex(saltBytes);

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    256
  );

  return {
    hash: bytesToHex(new Uint8Array(derivedBits)),
    salt,
  };
}

export async function verifySecret(secret: string, storedHash: string, storedSalt: string): Promise<boolean> {
  if (!storedHash || !storedSalt) return false;
  const { hash } = await hashSecret(secret, storedSalt);
  return constantTimeEqual(hash, storedHash);
}

export function normalizeEmail(email: string): string {
  return String(email || "").trim().toLowerCase();
}

export function toPublicUser(u: UserRow): PublicUser {
  const isAuth = u.role === "authorizer";
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: isAuth ? "authorizer" : "user",
    fleet_access: isAuth || u.fleet_access === 1,
    fleet_requested: u.fleet_requested === 1,
    created_at: u.created_at,
  };
}

export function parseCookies(cookieHeader: string | null): Record<string, string> {
  const map: Record<string, string> = {};
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) map[key] = decodeURIComponent(val);
  }
  return map;
}

export function buildSessionCookie(token: string, requestUrl: string, maxAgeSeconds = 30 * 24 * 60 * 60): string {
  const isHttps = new URL(requestUrl).protocol === "https:";
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

export function buildClearSessionCookie(requestUrl: string): string {
  return buildSessionCookie("", requestUrl, 0);
}

export async function createSession(db: D1Database, userId: number): Promise<string> {
  const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
  const token = bytesToHex(tokenBytes);
  const now = Date.now();
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(now + SESSION_TTL_MS).toISOString();

  await db
    .prepare("INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .bind(token, userId, expiresAt, createdAt)
    .run();

  return token;
}

export function extractSessionToken(request: Request): string | null {
  const authHeader = request.headers.get("Authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookies = parseCookies(request.headers.get("Cookie"));
  return cookies[SESSION_COOKIE_NAME] || null;
}

/**
 * Resolves the currently signed-in user from the session cookie/token.
 * Also applies AUTHORIZER_EMAIL auto-recognition if configured in Cloudflare env.
 */
export async function getSessionUser(request: Request, env: AuthEnv): Promise<UserRow | null> {
  await ensureAppTables(env.DB);
  const token = extractSessionToken(request);
  if (!token) return null;

  const row = await env.DB.prepare(
    `SELECT u.*
     FROM sessions s
     JOIN users u ON s.user_id = u.id
     WHERE s.token = ?`
  )
    .bind(token)
    .first<UserRow>();

  if (!row) return null;

  if (Date.parse(row.expires_at) <= Date.now()) {
    await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
    return null;
  }

  // If AUTHORIZER_EMAIL env var is configured, ensure that user has authorizer role + fleet_access
  const configuredAuthEmail = env.AUTHORIZER_EMAIL ? normalizeEmail(env.AUTHORIZER_EMAIL) : "";
  if (configuredAuthEmail && row.email === configuredAuthEmail && (row.role !== "authorizer" || row.fleet_access !== 1)) {
    await env.DB.prepare(
      "UPDATE users SET role = 'authorizer', fleet_access = 1, fleet_requested = 0 WHERE id = ?"
    )
      .bind(row.id)
      .run();
    row.role = "authorizer";
    row.fleet_access = 1;
    row.fleet_requested = 0;
  }

  return row;
}

export async function hasAnyAuthorizer(db: D1Database): Promise<boolean> {
  const row = await db
    .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'authorizer'")
    .first<{ cnt: number }>();
  return Number(row?.cnt || 0) > 0;
}

export function generateSixDigitCode(): string {
  const buf = crypto.getRandomValues(new Uint32Array(1));
  return String(100000 + (buf[0] % 900000));
}

export function isDeveloperAuthorized(request: Request, env: AuthEnv): boolean {
  const configured = env.DEVELOPER_ADMIN_KEY?.trim();
  if (!configured) return false;
  const provided = request.headers.get("X-Developer-Key")?.trim() || "";
  if (!provided) return false;
  return constantTimeEqual(provided, configured);
}
