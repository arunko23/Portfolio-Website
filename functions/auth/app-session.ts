import { AuthEnv, buildSessionCookie } from "../_shared/auth";
import { ensureAppTables } from "../_shared/db";

export const onRequestGet: PagesFunction<AuthEnv> = async (context) => {
  const { request, env } = context;
  const url = new URL(request.url);
  const code = url.searchParams.get("code")?.trim();

  if (!code) {
    return Response.redirect(`${url.origin}/MapLocate?auth_msg=google_failed`, 302);
  }

  try {
    await ensureAppTables(env.DB);

    const row = await env.DB.prepare(
      "SELECT code, session_token, expires_at FROM auth_handoffs WHERE code = ?"
    )
      .bind(code)
      .first<{ code: string; session_token: string; expires_at: string }>();

    if (!row) {
      return Response.redirect(`${url.origin}/MapLocate?auth_msg=google_state_invalid`, 302);
    }

    // One-time use: delete immediately
    await env.DB.prepare("DELETE FROM auth_handoffs WHERE code = ?").bind(code).run();

    if (Date.parse(row.expires_at) <= Date.now()) {
      return Response.redirect(`${url.origin}/MapLocate?auth_msg=google_state_invalid`, 302);
    }

    const sessionRow = await env.DB.prepare(
      "SELECT token FROM sessions WHERE token = ?"
    )
      .bind(row.session_token)
      .first<{ token: string }>();

    if (!sessionRow) {
      return Response.redirect(`${url.origin}/MapLocate?auth_msg=google_failed`, 302);
    }

    const headers = new Headers({ Location: `${url.origin}/MapLocate` });
    headers.append("Set-Cookie", buildSessionCookie(row.session_token, request.url));
    headers.set("Cache-Control", "no-store");

    return new Response(null, { status: 302, headers });
  } catch (error) {
    console.error("app-session error:", error);
    return Response.redirect(`${url.origin}/MapLocate?auth_msg=google_failed`, 302);
  }
};
