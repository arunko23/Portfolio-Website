import { ensureAppTables, normalizeIsoTimestamp } from "./_shared/db";

interface Env {
  DB: D1Database;
}

interface BirdStrikeRow {
  id: number;
  title: string | null;
  location_name: string | null;
  lat: number;
  lng: number;
  altitude: string | null;
  bird_type: string | null;
  bird_count: string | null;
  description: string | null;
  created_by_user_id: number | null;
  created_by_name: string | null;
  created_at: string;
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  try {
    await ensureAppTables(context.env.DB);
    const { results } = await context.env.DB.prepare(
      `SELECT id, title, location_name, lat, lng, altitude, bird_type, bird_count, description,
              created_by_user_id, created_by_name, created_at
       FROM bird_strikes
       ORDER BY id DESC`
    ).all<BirdStrikeRow>();

    const rows = (results || []).map((r) => ({
      ...r,
      created_at: normalizeIsoTimestamp(r.created_at) || r.created_at,
    }));

    return new Response(JSON.stringify(rows), {
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("bird-strikes GET error:", error);
    return new Response(JSON.stringify({ error: "Failed to fetch bird strikes" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};
