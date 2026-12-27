import { AuthEnv, errorResponse, getSessionUser, jsonResponse } from "./_shared/auth";
import { ensureAppTables } from "./_shared/db";
import { HELIPADS_SEED } from "./_shared/helipads-data";

interface Env extends AuthEnv {
  DB: D1Database;
}

export interface HelipadRow {
  id: number;
  name: string;
  lat: number;
  lng: number;
  lat_dms: string | null;
  lon_dms: string | null;
  icao_code: string | null;
  iata_code: string | null;
  created_by_user_id: number | null;
  created_by_name: string | null;
  created_at: string;
}

let helipadsEnsured = false;

function toDms(deg: number, isLat: boolean): string {
  const hemi = isLat ? (deg >= 0 ? "N" : "S") : (deg >= 0 ? "E" : "W");
  const abs = Math.abs(deg);
  const d = Math.floor(abs);
  const minFull = (abs - d) * 60;
  let m = Math.floor(minFull);
  let s = Math.round((minFull - m) * 60);
  if (s === 60) {
    s = 0;
    m += 1;
  }
  const dd = isLat ? String(d).padStart(2, "0") : String(d).padStart(2, "0");
  return `${dd}°${String(m).padStart(2, "0")}'${String(s).padStart(2, "0")}"${hemi}`;
}

async function ensureAndSeedHelipads(db: D1Database): Promise<void> {
  if (helipadsEnsured) return;

  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS helipads (
        id                 INTEGER PRIMARY KEY AUTOINCREMENT,
        name               TEXT NOT NULL,
        lat                REAL NOT NULL,
        lng                REAL NOT NULL,
        lat_dms            TEXT,
        lon_dms            TEXT,
        icao_code          TEXT,
        iata_code          TEXT,
        created_by_user_id INTEGER,
        created_by_name    TEXT,
        created_at         DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `),
    db.prepare(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_helipads_unique
      ON helipads (name, lat, lng)
    `),
  ]);

  // Safe migration for tables created before ownership columns existed
  try {
    await db.prepare("ALTER TABLE helipads ADD COLUMN created_by_user_id INTEGER").run();
  } catch {
    // Column already exists
  }
  try {
    await db.prepare("ALTER TABLE helipads ADD COLUMN created_by_name TEXT").run();
  } catch {
    // Column already exists
  }

  const countRow = await db
    .prepare("SELECT COUNT(*) AS cnt FROM helipads")
    .first<{ cnt: number }>();

  if (!countRow || Number(countRow.cnt) === 0) {
    const stmtSql = `
      INSERT OR IGNORE INTO helipads (name, lat, lng, lat_dms, lon_dms, icao_code, iata_code)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `;
    const BATCH_SIZE = 50;
    for (let i = 0; i < HELIPADS_SEED.length; i += BATCH_SIZE) {
      const chunk = HELIPADS_SEED.slice(i, i + BATCH_SIZE);
      await db.batch(
        chunk.map((h) =>
          db
            .prepare(stmtSql)
            .bind(
              h.name,
              h.lat,
              h.lng,
              h.lat_dms || null,
              h.lon_dms || null,
              h.icao_code || null,
              h.iata_code || null
            )
        )
      );
    }
  }

  helipadsEnsured = true;
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  try {
    await ensureAndSeedHelipads(env.DB);

    const url = new URL(request.url);
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();

    let rows: HelipadRow[] = [];
    if (q) {
      const pattern = `%${q}%`;
      const { results } = await env.DB.prepare(
        `SELECT id, name, lat, lng, lat_dms, lon_dms, icao_code, iata_code,
                created_by_user_id, created_by_name, created_at
         FROM helipads
         WHERE LOWER(name) LIKE ?
            OR LOWER(COALESCE(icao_code, '')) LIKE ?
            OR LOWER(COALESCE(iata_code, '')) LIKE ?
         ORDER BY LOWER(name) ASC`
      )
        .bind(pattern, pattern, pattern)
        .all<HelipadRow>();
      rows = results || [];
    } else {
      const { results } = await env.DB.prepare(
        `SELECT id, name, lat, lng, lat_dms, lon_dms, icao_code, iata_code,
                created_by_user_id, created_by_name, created_at
         FROM helipads
         ORDER BY LOWER(name) ASC`
      ).all<HelipadRow>();
      rows = results || [];
    }

    return new Response(JSON.stringify(rows), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("helipads GET error:", error);
    return new Response(
      JSON.stringify({ error: "Failed to fetch helipads" }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }
    );
  }
};

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  try {
    await ensureAppTables(env.DB);
    await ensureAndSeedHelipads(env.DB);

    const user = await getSessionUser(request, env);
    if (!user) {
      return errorResponse("Login required to add a helipad", 401, { authRequired: true });
    }

    const body = (await request.json().catch(() => ({}))) as {
      name?: string;
      lat?: number | string;
      lng?: number | string;
      icao_code?: string;
      iata_code?: string;
    };

    const name = String(body.name || "").replace(/\s+/g, " ").trim();
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    const icaoCode = String(body.icao_code || "").trim() || null;
    const iataCode = String(body.iata_code || "").trim() || null;

    if (!name) {
      return errorResponse("Helipad name is required", 400);
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      return errorResponse("Valid latitude (-90 to 90) and longitude (-180 to 180) are required", 400);
    }

    const cleanLat = Math.round(lat * 10_000_000) / 10_000_000;
    const cleanLng = Math.round(lng * 10_000_000) / 10_000_000;
    const latDms = toDms(cleanLat, true);
    const lonDms = toDms(cleanLng, false);

    const dup = await env.DB.prepare(
      "SELECT id FROM helipads WHERE LOWER(name) = LOWER(?) AND ABS(lat - ?) < 0.00001 AND ABS(lng - ?) < 0.00001"
    )
      .bind(name, cleanLat, cleanLng)
      .first<{ id: number }>();

    if (dup) {
      return errorResponse("A helipad with the same name and coordinates already exists", 409);
    }

    const insertRes = await env.DB.prepare(
      `INSERT INTO helipads (name, lat, lng, lat_dms, lon_dms, icao_code, iata_code, created_by_user_id, created_by_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(name, cleanLat, cleanLng, latDms, lonDms, icaoCode, iataCode, user.id, user.name)
      .run();

    const newId = Number(insertRes.meta?.last_row_id || 0);
    const created = await env.DB.prepare(
      `SELECT id, name, lat, lng, lat_dms, lon_dms, icao_code, iata_code,
              created_by_user_id, created_by_name, created_at
       FROM helipads WHERE id = ?`
    )
      .bind(newId)
      .first<HelipadRow>();

    return jsonResponse({ success: true, helipad: created }, 201);
  } catch (error) {
    console.error("helipads POST error:", error);
    return errorResponse(error instanceof Error ? error.message : "Failed to add helipad", 500);
  }
};

export const onRequestDelete: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  try {
    await ensureAppTables(env.DB);
    await ensureAndSeedHelipads(env.DB);

    const user = await getSessionUser(request, env);
    if (!user) {
      return errorResponse("Login required to delete a helipad", 401);
    }

    const url = new URL(request.url);
    const idParam = url.searchParams.get("id");
    const helipadId = idParam ? parseInt(idParam, 10) : NaN;
    if (isNaN(helipadId)) {
      return errorResponse("Missing or invalid helipad id", 400);
    }

    const existing = await env.DB.prepare(
      "SELECT id, created_by_user_id FROM helipads WHERE id = ?"
    )
      .bind(helipadId)
      .first<{ id: number; created_by_user_id: number | null }>();

    if (!existing) {
      return errorResponse("Helipad not found", 404);
    }

    if (!existing.created_by_user_id || Number(existing.created_by_user_id) !== Number(user.id)) {
      return errorResponse("Only the person who added this helipad can delete it", 403);
    }

    await env.DB.prepare("DELETE FROM helipads WHERE id = ?").bind(helipadId).run();
    return jsonResponse({ success: true, id: helipadId });
  } catch (error) {
    console.error("helipads DELETE error:", error);
    return errorResponse(error instanceof Error ? error.message : "Failed to delete helipad", 500);
  }
};
