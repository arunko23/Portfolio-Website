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

function randomHex(byteCount = 24): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteCount));
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function buildAppReturnPage(appUri: string, titleText: string, subtitleText: string, extraHeaders?: Headers): Response {
  const safeHref = appUri
    .split("&").join("&amp;")
    .split('"').join("&quot;")
    .split("<").join("&lt;")
    .split(">").join("&gt;");
  const jsTarget = JSON.stringify(appUri);
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta http-equiv="refresh" content="0;url=${safeHref}" />
<title>Returning to MapLocate…</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#F8F9FA; color:#202124; display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; padding:24px; text-align:center; }
  .card { background:#fff; border:1px solid #DADCE0; border-radius:16px; padding:28px 24px; max-width:360px; width:100%; box-shadow:0 2px 8px rgba(60,64,67,0.12); }
  h1 { margin:0 0 8px; font-size:18px; }
  p { margin:0 0 20px; font-size:13.5px; color:#5F6368; line-height:1.45; }
  a.btn { display:inline-block; background:#1A73E8; color:#fff; text-decoration:none; font-weight:600; font-size:14px; padding:11px 22px; border-radius:999px; }
</style>
</head>
<body>
  <div class="card">
    <h1>${titleText}</h1>
    <p>${subtitleText}</p>
    <a class="btn" href="${safeHref}">Open MapLocate App</a>
  </div>
  <script>
    setTimeout(function () { window.location.replace(${jsTarget}); }, 50);
  </script>
</body>
</html>`;

  const headers = extraHeaders ? new Headers(extraHeaders) : new Headers();
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(html, { status: 200, headers });
}

function redirectWithError(
  origin: string,
  code: string,
  requestUrl: string,
  isAndroid = false
): Response {
  const headers = new Headers();
  headers.append("Set-Cookie", clearStateCookie(requestUrl));
  if (isAndroid) {
    return buildAppReturnPage(
      `maplocate://auth?auth_msg=${encodeURIComponent(code)}`,
      "Sign-In Not Completed",
      "Tap below to return to MapLocate.",
      headers
    );
  }
  headers.set("Location", `${origin}/MapLocate.html?auth_msg=${encodeURIComponent(code)}`);
  return new Response(null, { status: 302, headers });
}

export const onRequestGet: PagesFunction<AuthEnv> = async (context) => {
  const { request, env } = context;
  const url = new URL(request.url);
  const origin = url.origin;

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const isAndroid = Boolean(state && state.startsWith("android."));

  const oauthError = url.searchParams.get("error");
  if (oauthError) {
    return redirectWithError(origin, "google_cancelled", request.url, isAndroid);
  }

  const cookies = parseCookies(request.headers.get("Cookie"));
  const expectedState = cookies[STATE_COOKIE];

  if (!code || !state || !expectedState || state !== expectedState) {
    return redirectWithError(origin, "google_state_invalid", request.url, isAndroid);
  }

  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return redirectWithError(origin, "google_not_configured", request.url, isAndroid);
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
      return redirectWithError(origin, "google_failed", request.url, isAndroid);
    }

    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      return redirectWithError(origin, "google_failed", request.url, isAndroid);
    }

    const userInfoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (!userInfoRes.ok) {
      return redirectWithError(origin, "google_failed", request.url, isAndroid);
    }

    const profile = (await userInfoRes.json()) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
    };

    if (!profile.email || !profile.sub) {
      return redirectWithError(origin, "google_failed", request.url, isAndroid);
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
      return redirectWithError(origin, "google_failed", request.url, isAndroid);
    }

    const sessionToken = await createSession(env.DB, user.id);

    if (isAndroid) {
      const handoffCode = randomHex(24);
      const nowIso = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 3 * 60_000).toISOString();
      await env.DB.batch([
        env.DB.prepare("DELETE FROM auth_handoffs WHERE expires_at <= ?").bind(nowIso),
        env.DB.prepare(
          "INSERT INTO auth_handoffs (code, session_token, expires_at) VALUES (?, ?, ?)"
        ).bind(handoffCode, sessionToken, expiresAt),
      ]);
      const headers = new Headers();
      headers.append("Set-Cookie", clearStateCookie(request.url));
      return buildAppReturnPage(
        `maplocate://auth?code=${encodeURIComponent(handoffCode)}`,
        "Signed In with Google",
        "Returning you to the MapLocate app…",
        headers
      );
    }

    const headers = new Headers({ Location: `${origin}/MapLocate.html` });
    headers.append("Set-Cookie", buildSessionCookie(sessionToken, request.url));
    headers.append("Set-Cookie", clearStateCookie(request.url));

    return new Response(null, { status: 302, headers });
  } catch (error) {
    console.error("google-callback error:", error);
    return redirectWithError(origin, "google_failed", request.url, isAndroid);
  }
};
