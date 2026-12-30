import { AuthEnv, errorResponse, getSessionUser, jsonResponse } from "./_shared/auth";
import { ensureAppTables } from "./_shared/db";
import { serializeImageUrls, validateAndUploadPhotos } from "./_shared/imagekit";

interface Env extends AuthEnv {
  DB: D1Database;
  IMAGEKIT_PRIVATE_KEY: string;
  IMAGEKIT_PUBLIC_KEY: string;
  IMAGEKIT_URL_ENDPOINT: string;
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  try {
    await ensureAppTables(env.DB);
    const user = await getSessionUser(request, env);
    if (!user) {
      return errorResponse("Login required to log a hazard point", 401, { authRequired: true });
    }

    const formData = await request.formData();

    const sector = String(formData.get("sector") || "").trim();
    const lat = parseFloat(formData.get("lat") as string);
    const lng = parseFloat(formData.get("lng") as string);
    const pic = String(formData.get("pic") || "").trim();
    const obstacleRiskId = parseInt(formData.get("obstacle_risk_id") as string, 10);
    const burnoutRiskId = parseInt(formData.get("burnout_risk_id") as string, 10);
    const animalRiskId = parseInt(formData.get("animal_risk_id") as string, 10);
    const securityRiskId = parseInt(formData.get("security_risk_id") as string, 10);
    const sizeRiskId = parseInt(formData.get("size_risk_id") as string, 10);
    const remarks = String(formData.get("remarks") || "").trim();
    const multiPhotos = formData.getAll("photos").filter((v): v is File => v instanceof File && v.size > 0);
    const singlePhoto = formData.get("photo");
    const photoFiles = multiPhotos.length > 0
      ? multiPhotos
      : singlePhoto instanceof File && singlePhoto.size > 0
        ? [singlePhoto]
        : [];

    if (
      !sector ||
      isNaN(lat) || isNaN(lng) ||
      !pic ||
      isNaN(obstacleRiskId) ||
      isNaN(burnoutRiskId) ||
      isNaN(animalRiskId) ||
      isNaN(securityRiskId) ||
      isNaN(sizeRiskId)
    ) {
      return errorResponse("Missing required fields", 400);
    }

    const uploadRes = await validateAndUploadPhotos(photoFiles, env.IMAGEKIT_PRIVATE_KEY);
    if (uploadRes.error) {
      return errorResponse(uploadRes.error, 400);
    }
    const imageUrl = serializeImageUrls(uploadRes.imageUrls);

    const { results: riskRows } = await env.DB.prepare("SELECT id, name FROM risks")
      .all<{ id: number; name: string }>();
    const riskNameById = new Map<number, string>();
    for (const r of riskRows || []) {
      riskNameById.set(r.id, r.name);
    }

    const nowIso = new Date().toISOString();

    const locationInsert = await env.DB.prepare(
      "INSERT INTO locations (name, lat, lng) VALUES (?, ?, ?) RETURNING id"
    )
      .bind(sector, lat, lng)
      .first<{ id: number }>();

    const locationId = locationInsert!.id;

    const subInsert = await env.DB.prepare(
      `INSERT INTO submissions
        (location_id, pic, obstacle_risk_id, burnout_risk_id, animal_risk_id, security_risk_id, size_risk_id, remarks, image_url, created_by_user_id, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING id`
    )
      .bind(
        locationId,
        pic,
        obstacleRiskId,
        burnoutRiskId,
        animalRiskId,
        securityRiskId,
        sizeRiskId,
        remarks || null,
        imageUrl,
        user.id,
        user.name,
        nowIso
      )
      .first<{ id: number }>();

    const submissionId = subInsert!.id;

    await env.DB.prepare(
      `INSERT INTO submission_logs
        (submission_id, action, sector_name, pic, obstacle_risk, burnout_risk, animal_risk, security_risk, size_risk, remarks, image_url, logged_by_user_id, logged_by_name, logged_at)
       VALUES (?, 'created', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        submissionId,
        sector,
        pic,
        riskNameById.get(obstacleRiskId) || "Low",
        riskNameById.get(burnoutRiskId) || "Low",
        riskNameById.get(animalRiskId) || "Low",
        riskNameById.get(securityRiskId) || "Low",
        riskNameById.get(sizeRiskId) || "Low",
        remarks || null,
        imageUrl,
        user.id,
        user.name,
        nowIso
      )
      .run();

    return jsonResponse({
      success: true,
      id: submissionId,
      created_at: nowIso,
      message: "Submission saved",
    });
  } catch (error) {
    console.error(error);
    return errorResponse("Failed to process submission", 500);
  }
};
