import { ensureAppTables, normalizeIsoTimestamp } from "./_shared/db";

interface Env {
  DB: D1Database;
}

interface HtLineRow {
  id: number;
  name: string;
  lat1: number;
  lng1: number;
  lat2: number;
  lng2: number;
  points: string | null;
  created_by_user_id: number | null;
  created_by_name: string | null;
  created_at: string;
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  try {
    await ensureAppTables(context.env.DB);
    const { results } = await context.env.DB.prepare(
      "SELECT id, name, lat1, lng1, lat2, lng2, points, created_by_user_id, created_by_name, created_at FROM ht_lines"
    ).all<HtLineRow>();

    const lines = (results || []).map((row) => {
      let parsedPoints: { lat: number; lng: number }[] | null = null;
      if (row.points) {
        try {
          const candidate = JSON.parse(row.points);
          if (Array.isArray(candidate) && candidate.length >= 2) {
            parsedPoints = candidate;
          }
        } catch {
          parsedPoints = null;
        }
      }
      if (!parsedPoints) {
        parsedPoints = [
          { lat: row.lat1, lng: row.lng1 },
          { lat: row.lat2, lng: row.lng2 },
        ];
      }

      return {
        id: row.id,
        name: row.name,
        lat1: row.lat1,
        lng1: row.lng1,
        lat2: row.lat2,
        lng2: row.lng2,
        points: parsedPoints,
        created_by_user_id: row.created_by_user_id,
        created_by_name: row.created_by_name,
        created_at: normalizeIsoTimestamp(row.created_at) || row.created_at,
      };
    });

    return new Response(JSON.stringify(lines), {
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("lines GET error:", error);
    return new Response(JSON.stringify({ error: "Failed to fetch lines" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};
