import { AuthEnv, errorResponse, getSessionUser, jsonResponse } from "./_shared/auth";
import { ensureAppTables } from "./_shared/db";
import { MAX_HAZARD_PHOTOS, parseImageUrls, serializeImageUrls, validateAndUploadPhotos } from "./_shared/imagekit";

interface Env extends AuthEnv {
  DB: D1Database;
  IMAGEKIT_PRIVATE_KEY: string;
}

interface LogRow {
  id: number;
  submission_id: number;
  action: string;
  image_url: string | null;
  logged_by_user_id: number | null;
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  try {
    await ensureAppTables(env.DB);
    const user = await getSessionUser(request, env);
    if (!user) {
      return errorResponse("Login required to edit an update log", 401, { authRequired: true });
    }

    const formData = await request.formData();
    const logId = parseInt(String(formData.get("log_id") || ""), 10);
    const sector = String(formData.get("sector") || "").trim();
    const pic = String(formData.get("pic") || "").trim();
    const obstacleRiskId = parseInt(String(formData.get("obstacle_risk_id") || ""), 10);
    const burnoutRiskId = parseInt(String(formData.get("burnout_risk_id") || ""), 10);
    const animalRiskId = parseInt(String(formData.get("animal_risk_id") || ""), 10);
    const securityRiskId = parseInt(String(formData.get("security_risk_id") || ""), 10);
    const sizeRiskId = parseInt(String(formData.get("size_risk_id") || ""), 10);
    const remarks = String(formData.get("remarks") || "").trim();
    const multiPhotos = formData.getAll("photos").filter((v): v is File => v instanceof File && v.size > 0);
    const singlePhoto = formData.get("photo");
    const photoFiles = multiPhotos.length > 0
      ? multiPhotos
      : singlePhoto instanceof File && singlePhoto.size > 0
        ? [singlePhoto]
        : [];
    const hasExistingPhotosField = formData.has("existing_photos");
    const existingPhotosRaw = hasExistingPhotosField ? String(formData.get("existing_photos") || "") : null;

    if (
      isNaN(logId) ||
      !sector ||
      !pic ||
      isNaN(obstacleRiskId) ||
      isNaN(burnoutRiskId) ||
      isNaN(animalRiskId) ||
      isNaN(securityRiskId) ||
      isNaN(sizeRiskId)
    ) {
      return errorResponse("Missing required fields", 400);
    }

    const existingLog = await env.DB.prepare(
      "SELECT id, submission_id, action, image_url, logged_by_user_id FROM submission_logs WHERE id = ?"
    )
      .bind(logId)
      .first<LogRow>();

    if (!existingLog) {
      return errorResponse("Log entry not found", 404);
    }
    if (existingLog.action !== "updated") {
      return errorResponse("Only update log entries can be edited here", 400);
    }
    if (!existingLog.logged_by_user_id || Number(existingLog.logged_by_user_id) !== Number(user.id)) {
      return errorResponse("Only the person who posted this update can edit it", 403);
    }

    let keptUrls: string[] = parseImageUrls(existingLog.image_url);
    if (hasExistingPhotosField && existingPhotosRaw !== null) {
      const allowedSet = new Set(keptUrls);
      keptUrls = parseImageUrls(existingPhotosRaw).filter((u) => allowedSet.has(u));
    }

    let imageUrl: string | null = serializeImageUrls(keptUrls);
    if (photoFiles.length > 0) {
      const baseUrls = hasExistingPhotosField ? keptUrls : [];
      const remainingSlots = Math.max(0, MAX_HAZARD_PHOTOS - baseUrls.length);
      if (photoFiles.length > remainingSlots) {
        return errorResponse(`Maximum ${MAX_HAZARD_PHOTOS} photos allowed`, 400);
      }
      const uploadRes = await validateAndUploadPhotos(photoFiles, env.IMAGEKIT_PRIVATE_KEY, remainingSlots);
      if (uploadRes.error) {
        return errorResponse(uploadRes.error, 400);
      }
      imageUrl = serializeImageUrls([...baseUrls, ...uploadRes.imageUrls]);
    }

    const { results: riskRows } = await env.DB.prepare("SELECT id, name FROM risks")
      .all<{ id: number; name: string }>();
    const riskNameById = new Map<number, string>();
    for (const r of riskRows || []) {
      riskNameById.set(r.id, r.name);
    }

    const latestRow = await env.DB.prepare(
      "SELECT id FROM submission_logs WHERE submission_id = ? ORDER BY id DESC LIMIT 1"
    )
      .bind(existingLog.submission_id)
      .first<{ id: number }>();

    const statements: D1PreparedStatement[] = [
      env.DB.prepare(
        `UPDATE submission_logs
         SET sector_name = ?, pic = ?, obstacle_risk = ?, burnout_risk = ?,
             animal_risk = ?, security_risk = ?, size_risk = ?, remarks = ?, image_url = ?
         WHERE id = ?`
      ).bind(
        sector,
        pic,
        riskNameById.get(obstacleRiskId) || "Low",
        riskNameById.get(burnoutRiskId) || "Low",
        riskNameById.get(animalRiskId) || "Low",
        riskNameById.get(securityRiskId) || "Low",
        riskNameById.get(sizeRiskId) || "Low",
        remarks || null,
        imageUrl,
        logId
      ),
    ];

    // If editing the latest log entry, keep the parent submission card in sync
    if (latestRow && Number(latestRow.id) === Number(logId)) {
      const parentSub = await env.DB.prepare(
        "SELECT location_id FROM submissions WHERE id = ?"
      )
        .bind(existingLog.submission_id)
        .first<{ location_id: number }>();

      if (parentSub) {
        statements.push(
          env.DB.prepare("UPDATE locations SET name = ? WHERE id = ?").bind(sector, parentSub.location_id),
          env.DB.prepare(
            `UPDATE submissions
             SET pic = ?, obstacle_risk_id = ?, burnout_risk_id = ?, animal_risk_id = ?,
                 security_risk_id = ?, size_risk_id = ?, remarks = ?, image_url = ?
             WHERE id = ?`
          ).bind(
            pic,
            obstacleRiskId,
            burnoutRiskId,
            animalRiskId,
            securityRiskId,
            sizeRiskId,
            remarks || null,
            imageUrl,
            existingLog.submission_id
          )
        );
      }
    }

    await env.DB.batch(statements);

    return jsonResponse({
      success: true,
      submission_id: existingLog.submission_id,
      log_id: logId,
      image_url: imageUrl,
    });
  } catch (error) {
    console.error("update-submission-log error:", error);
    return errorResponse(error instanceof Error ? error.message : "Failed to edit update log", 500);
  }
};
