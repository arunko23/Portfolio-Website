import { AuthEnv, errorResponse, getSessionUser, jsonResponse } from "./_shared/auth";
import { ensureAppTables } from "./_shared/db";

interface Env extends AuthEnv {
  DB: D1Database;
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  try {
    await ensureAppTables(env.DB);
    const user = await getSessionUser(request, env);
    if (!user) {
      return errorResponse("Login required to log a bird strike", 401, { authRequired: true });
    }

    const body = (await request.json()) as {
      title?: string;
      location_name?: string;
      lat?: number | string;
      lng?: number | string;
      altitude?: string;
      bird_type?: string;
      bird_count?: string;
      description?: string;
    };

    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return errorResponse("Valid location coordinates are required", 400);
    }

    const title = String(body.title || "").trim() || null;
    const locationName = String(body.location_name || "").trim() || null;
    const altitude = String(body.altitude || "").trim() || null;
    const birdType = String(body.bird_type || "").trim() || null;
    const birdCount = String(body.bird_count || "").trim() || null;
    const description = String(body.description || "").trim() || null;
    const nowIso = new Date().toISOString();

    const inserted = await env.DB.prepare(
      `INSERT INTO bird_strikes
        (title, location_name, lat, lng, altitude, bird_type, bird_count, description, created_by_user_id, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING id`
    )
      .bind(
        title,
        locationName,
        lat,
        lng,
        altitude,
        birdType,
        birdCount,
        description,
        user.id,
        user.name,
        nowIso
      )
      .first<{ id: number }>();

    return jsonResponse({
      success: true,
      id: inserted!.id,
      created_at: nowIso,
    });
  } catch (error) {
    console.error("submit-bird-strike error:", error);
    return errorResponse("Failed to save bird strike", 500);
  }
};
