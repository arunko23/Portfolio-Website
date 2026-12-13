import {
  AuthEnv,
  errorResponse,
  getSessionUser,
  jsonResponse,
  toPublicUser,
} from "../_shared/auth";

export const onRequestPost: PagesFunction<AuthEnv> = async (context) => {
  const { request, env } = context;

  try {
    const user = await getSessionUser(request, env);
    if (!user) {
      return errorResponse("Please sign in first", 401);
    }

    if (user.role === "authorizer" || user.fleet_access === 1) {
      return jsonResponse({ success: true, user: toPublicUser(user) });
    }

    await env.DB.prepare("UPDATE users SET fleet_requested = 1 WHERE id = ?")
      .bind(user.id)
      .run();
    user.fleet_requested = 1;

    return jsonResponse({ success: true, user: toPublicUser(user) });
  } catch (error) {
    console.error("request-fleet error:", error);
    return errorResponse("Failed to submit fleet access request", 500);
  }
};
