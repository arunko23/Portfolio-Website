import {
  AuthEnv,
  getSessionUser,
  hasAnyAuthorizer,
  jsonResponse,
  toPublicUser,
} from "../_shared/auth";
import { ensureAppTables } from "../_shared/db";

export const onRequestGet: PagesFunction<AuthEnv> = async (context) => {
  const { request, env } = context;
  try {
    await ensureAppTables(env.DB);
    const [user, authorizerExists] = await Promise.all([
      getSessionUser(request, env),
      hasAnyAuthorizer(env.DB),
    ]);

    return jsonResponse({
      user: user ? toPublicUser(user) : null,
      hasAuthorizer: authorizerExists || Boolean(env.AUTHORIZER_EMAIL?.trim()),
      requiresSetupKey: Boolean(env.AUTHORIZER_SETUP_KEY?.trim()),
    });
  } catch (error) {
    console.error("auth/me error:", error);
    return jsonResponse({ user: null, hasAuthorizer: true, error: "Auth check failed" }, 500);
  }
};
