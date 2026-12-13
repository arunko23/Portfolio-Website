import { AuthEnv, errorResponse, getSessionUser, jsonResponse } from "./_shared/auth";
import { ensureAppTables } from "./_shared/db";

interface Env extends AuthEnv {
  DB: D1Database;
}

interface LinePoint {
  lat: number;
  lng: number;
}

function parsePointsFromForm(formData: FormData): LinePoint[] | null {
  const rawPoints = formData.get("points");
  if (typeof rawPoints === "string" && rawPoints.trim()) {
    try {
      const parsed = JSON.parse(rawPoints) as unknown[];
      if (Array.isArray(parsed)) {
        const clean: LinePoint[] = [];
        for (const pt of parsed) {
          const obj = pt as { lat?: unknown; lng?: unknown };
          const lat = Number(obj?.lat);
          const lng = Number(obj?.lng);
          if (
            Number.isFinite(lat) &&
            Number.isFinite(lng) &&
            lat >= -90 &&
            lat <= 90 &&
            lng >= -180 &&
            lng <= 180
          ) {
            clean.push({ lat, lng });
          } else {
            return null;
          }
        }
        return clean.length >= 2 ? clean : null;
      }
    } catch {
      return null;
    }
  }

  // Fallback for legacy 2-point submissions
  const lat1 = parseFloat(formData.get("lat1") as string);
  const lng1 = parseFloat(formData.get("lng1") as string);
  const lat2 = parseFloat(formData.get("lat2") as string);
  const lng2 = parseFloat(formData.get("lng2") as string);
  if ([lat1, lng1, lat2, lng2].some((v) => !Number.isFinite(v))) {
    return null;
  }
  return [
    { lat: lat1, lng: lng1 },
    { lat: lat2, lng: lng2 },
  ];
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  try {
    await ensureAppTables(env.DB);
    const user = await getSessionUser(request, env);
    if (!user) {
      return errorResponse("Login required to log a high tension line", 401, { authRequired: true });
    }

    const formData = await request.formData();
    const name = String(formData.get("name") || "").trim() || "High tension line";
    const points = parsePointsFromForm(formData);

    if (!points || points.length < 2) {
      return errorResponse("At least 2 valid points are required", 400);
    }

    const first = points[0];
    const last = points[points.length - 1];
    const nowIso = new Date().toISOString();

    const result = await env.DB.prepare(
      `INSERT INTO ht_lines (name, lat1, lng1, lat2, lng2, points, created_by_user_id, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING id`
    )
      .bind(
        name,
        first.lat,
        first.lng,
        last.lat,
        last.lng,
        JSON.stringify(points),
        user.id,
        user.name,
        nowIso
      )
      .first<{ id: number }>();

    return jsonResponse({ success: true, id: result!.id, points, created_at: nowIso });
  } catch (error) {
    console.error("submit-line error:", error);
    return errorResponse("Failed to save high tension line", 500);
  }
};
