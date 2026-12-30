import { AuthEnv, errorResponse, getSessionUser, jsonResponse } from "./_shared/auth";
import { ensureAppTables, normalizeIsoTimestamp } from "./_shared/db";
import { MAX_HAZARD_PHOTOS, parseImageUrls, serializeImageUrls, validateAndUploadPhotos } from "./_shared/imagekit";

interface Env extends AuthEnv {
  DB: D1Database;
  IMAGEKIT_PRIVATE_KEY: string;
  IMAGEKIT_PUBLIC_KEY: string;
  IMAGEKIT_URL_ENDPOINT: string;
}

interface ExistingSubmissionRow {
  id: number;
  location_id: number;
  location_name: string;
  pic: string;
  obstacle_risk: string;
  burnout_risk: string;
  animal_risk: string;
  security_risk: string;
  size_risk: string;
  remarks: string | null;
  image_url: string | null;
  created_by_user_id: number | null;
  created_by_name: string | null;
  created_at: string;
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  try {
    await ensureAppTables(env.DB);
    const user = await getSessionUser(request, env);
    if (!user) {
      return errorResponse("Login required to update a hazard point", 401, { authRequired: true });
    }

    const formData = await request.formData();
    const submissionId = parseInt(formData.get("submission_id") as string, 10);
    const sector = String(formData.get("sector") || "").trim();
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
    const hasExistingPhotosField = formData.has("existing_photos");
    const existingPhotosRaw = hasExistingPhotosField ? String(formData.get("existing_photos") || "") : null;

    if (
      isNaN(submissionId) ||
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

    const existing = await env.DB.prepare(
      `SELECT
        s.id, s.location_id, l.name as location_name, s.pic,
        o.name as obstacle_risk, b.name as burnout_risk, a.name as animal_risk,
        se.name as security_risk, si.name as size_risk,
        s.remarks, s.image_url, s.created_by_user_id, s.created_by_name, s.created_at
      FROM submissions s
      JOIN locations l ON s.location_id = l.id
      JOIN risks o ON s.obstacle_risk_id = o.id
      JOIN risks b ON s.burnout_risk_id = b.id
      JOIN risks a ON s.animal_risk_id = a.id
      JOIN risks se ON s.security_risk_id = se.id
      JOIN risks si ON s.size_risk_id = si.id
      WHERE s.id = ?`
    )
      .bind(submissionId)
      .first<ExistingSubmissionRow>();

    if (!existing) {
      return errorResponse("Hazard submission not found", 404);
    }

    let keptUrls: string[] = parseImageUrls(existing.image_url);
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

    // Safety backfill: if no 'created' log entry exists yet, preserve the original entry first
    const existingLogCount = await env.DB.prepare(
      "SELECT COUNT(*) as cnt FROM submission_logs WHERE submission_id = ?"
    )
      .bind(submissionId)
      .first<{ cnt: number }>();

    const statements: D1PreparedStatement[] = [];

    if (!existingLogCount || Number(existingLogCount.cnt) === 0) {
      statements.push(
        env.DB.prepare(
          `INSERT INTO submission_logs
            (submission_id, action, sector_name, pic, obstacle_risk, burnout_risk, animal_risk, security_risk, size_risk, remarks, image_url, logged_by_user_id, logged_by_name, logged_at)
           VALUES (?, 'created', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          submissionId,
          existing.location_name,
          existing.pic,
          existing.obstacle_risk,
          existing.burnout_risk,
          existing.animal_risk,
          existing.security_risk,
          existing.size_risk,
          existing.remarks || null,
          existing.image_url || null,
          existing.created_by_user_id,
          existing.created_by_name,
          normalizeIsoTimestamp(existing.created_at) || new Date().toISOString()
        )
      );
    }

    const nowIso = new Date().toISOString();

    statements.push(
      env.DB.prepare("UPDATE locations SET name = ? WHERE id = ?").bind(sector, existing.location_id),
      env.DB.prepare(
        `UPDATE submissions
         SET pic = ?, obstacle_risk_id = ?, burnout_risk_id = ?, animal_risk_id = ?, security_risk_id = ?, size_risk_id = ?,
             remarks = ?, image_url = ?, updated_at = ?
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
        nowIso,
        submissionId
      ),
      env.DB.prepare(
        `INSERT INTO submission_logs
          (submission_id, action, sector_name, pic, obstacle_risk, burnout_risk, animal_risk, security_risk, size_risk, remarks, image_url, logged_by_user_id, logged_by_name, logged_at)
         VALUES (?, 'updated', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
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
    );

    await env.DB.batch(statements);

    return jsonResponse({
      success: true,
      id: submissionId,
      updated_at: nowIso,
      message: "Hazard updated",
    });
  } catch (error) {
    console.error("update-submission error:", error);
    return errorResponse("Failed to update submission", 500);
  }
};
