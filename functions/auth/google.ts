import { AuthEnv } from "../_shared/auth";

const STATE_COOKIE = "maplocate_oauth_state";

function randomHex(byteCount = 24): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteCount));
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export const onRequestGet: PagesFunction<AuthEnv> = async (context) => {
  const { request, env } = context;
  const url = new URL(request.url);
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();

  const isAndroidApp = url.searchParams.get("app") === "android";

  if (!clientId || !clientSecret) {
    if (isAndroidApp) {
      return Response.redirect("maplocate://auth?auth_msg=google_not_configured", 302);
    }
    return Response.redirect(
      `${url.origin}/MapLocate.html?auth_msg=google_not_configured`,
      302
    );
  }

  const state = (isAndroidApp ? "android." : "") + randomHex(24);
  const redirectUri = `${url.origin}/auth/google-callback`;

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid email profile");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("prompt", "select_account");

  const isHttps = url.protocol === "https:";
  const cookieParts = [
    `${STATE_COOKIE}=${encodeURIComponent(state)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=600",
  ];
  if (isHttps) cookieParts.push("Secure");

  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl.toString(),
      "Set-Cookie": cookieParts.join("; "),
    },
  });
};
