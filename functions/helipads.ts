import { HELIPADS_SEED } from "./_shared/helipads-data";

interface Env {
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
  created_at: string;
}

let helipadsEnsured = false;

async function ensureAndSeedHelipads(db: D1Database): Promise<void> {
  if (helipadsEnsured) return;

  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS helipads (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        name       TEXT NOT NULL,
        lat        REAL NOT NULL,
        lng        REAL NOT NULL,
        lat_dms    TEXT,
        lon_dms    TEXT,
        icao_code  TEXT,
        iata_code  TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `),
    db.prepare(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_helipads_unique
      ON helipads (name, lat, lng)
    `),
  ]);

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
        `SELECT id, name, lat, lng, lat_dms, lon_dms, icao_code, iata_code, created_at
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
        `SELECT id, name, lat, lng, lat_dms, lon_dms, icao_code, iata_code, created_at
         FROM helipads
         ORDER BY LOWER(name) ASC`
      ).all<HelipadRow>();
      rows = results || [];
    }

    return new Response(JSON.stringify(rows), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=300",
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
