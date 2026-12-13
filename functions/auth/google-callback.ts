import {
  AuthEnv,
  buildSessionCookie,
  createSession,
  hashSecret,
  normalizeEmail,
  parseCookies,
  UserRow,
} from "../_shared/auth";
import { ensureAppTables } from "../_shared/db";

const STATE_COOKIE = "maplocate_oauth_state";

function clearStateCookie(requestUrl: string): string {
  const isHttps = new URL(requestUrl).protocol === "https:";
  const parts = [`${STATE_COOKIE}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

function redirectWithError(origin: string, code: string, requestUrl: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: `${origin}/MapLocate.html?auth_msg=${encodeURIComponent(code)}`,
      "Set-Cookie": clearStateCookie(requestUrl),
    },
  });
}

export const onRequestGet: PagesFunction<AuthEnv> = async (context) => {
  const { request, env } = context;
  const url = new URL(request.url);
  const origin = url.origin;

  const oauthError = url.searchParams.get("error");
  if (oauthError) {
    return redirectWithError(origin, "google_cancelled", request.url);
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookies = parseCookies(request.headers.get("Cookie"));
  const expectedState = cookies[STATE_COOKIE];

  if (!code || !state || !expectedState || state !== expectedState) {
    return redirectWithError(origin, "google_state_invalid", request.url);
  }

  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return redirectWithError(origin, "google_not_configured", request.url);
  }

  try {
    await ensureAppTables(env.DB);

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: `${origin}/auth/google-callback`,
        grant_type: "authorization_code",
      }),
    });

    if (!tokenRes.ok) {
      console.error("Google token exchange failed:", await tokenRes.text());
      return redirectWithError(origin, "google_failed", request.url);
    }

    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      return redirectWithError(origin, "google_failed", request.url);
    }

    const userInfoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (!userInfoRes.ok) {
      return redirectWithError(origin, "google_failed", request.url);
    }

    const profile = (await userInfoRes.json()) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
    };

    if (!profile.email || !profile.sub) {
      return redirectWithError(origin, "google_failed", request.url);
    }

    const email = normalizeEmail(profile.email);
    const displayName = String(profile.name || email.split("@")[0] || "Pilot").trim();
    const configuredAuthorizerEmail = env.AUTHORIZER_EMAIL
      ? normalizeEmail(env.AUTHORIZER_EMAIL)
      : "";

    let user = await env.DB.prepare("SELECT * FROM users WHERE email = ?")
      .bind(email)
      .first<UserRow>();

    if (!user) {
      const randomPass = crypto.randomUUID() + crypto.randomUUID();
      const pass = await hashSecret(randomPass);
      const isConfiguredAuthorizer = configuredAuthorizerEmail && email === configuredAuthorizerEmail;
      const role = isConfiguredAuthorizer ? "authorizer" : "user";
      const fleetAccess = isConfiguredAuthorizer ? 1 : 0;
      const createdAt = new Date().toISOString();

      user = await env.DB.prepare(
        `INSERT INTO users (
          name, email, google_sub, password_hash, password_salt, role, fleet_access, fleet_requested, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
        RETURNING *`
      )
        .bind(displayName, email, profile.sub, pass.hash, pass.salt, role, fleetAccess, createdAt)
        .first<UserRow>();
    } else {
      const shouldPromote =
        configuredAuthorizerEmail && email === configuredAuthorizerEmail &&
        (user.role !== "authorizer" || user.fleet_access !== 1);

      if (shouldPromote) {
        await env.DB.prepare(
          "UPDATE users SET google_sub = COALESCE(google_sub, ?), role = 'authorizer', fleet_access = 1, fleet_requested = 0 WHERE id = ?"
        )
          .bind(profile.sub, user.id)
          .run();
      } else if (!user.google_sub) {
        await env.DB.prepare("UPDATE users SET google_sub = ? WHERE id = ?")
          .bind(profile.sub, user.id)
          .run();
      }
    }

    if (!user) {
      return redirectWithError(origin, "google_failed", request.url);
    }

    const sessionToken = await createSession(env.DB, user.id);
    const headers = new Headers({ Location: `${origin}/MapLocate.html` });
    headers.append("Set-Cookie", buildSessionCookie(sessionToken, request.url));
    headers.append("Set-Cookie", clearStateCookie(request.url));

    return new Response(null, { status: 302, headers });
  } catch (error) {
    console.error("google-callback error:", error);
    return redirectWithError(origin, "google_failed", request.url);
  }
};
