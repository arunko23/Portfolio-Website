import { WORLDBANK_GRID_PREFIX, WORLDBANK_GRID_SEED } from './_shared/worldbank-grid';

interface Env {
  DB: D1Database;
}

let worldBankGridEnsured = false;

async function ensureWorldBankGridSeeded(db: D1Database): Promise<void> {
  if (worldBankGridEnsured) return;
  try {
    const row = await db
      .prepare('SELECT COUNT(*) AS cnt FROM cable_lines WHERE line_group LIKE ?')
      .bind(`${WORLDBANK_GRID_PREFIX}%`)
      .first<{ cnt: number }>();

    if (!row || Number(row.cnt) === 0) {
      const sql =
        'INSERT INTO cable_lines (name, line_group, coordinates) SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM cable_lines WHERE name = ? AND line_group = ?)';
      const BATCH_SIZE = 25;
      for (let i = 0; i < WORLDBANK_GRID_SEED.length; i += BATCH_SIZE) {
        const chunk = WORLDBANK_GRID_SEED.slice(i, i + BATCH_SIZE);
        await db.batch(
          chunk.map((item) =>
            db.prepare(sql).bind(item.name, item.group, JSON.stringify(item.coordinates), item.name, item.group)
          )
        );
      }
    }
    worldBankGridEnsured = true;
  } catch (err) {
    console.warn('World Bank grid auto-seed skipped:', err);
  }
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const { env } = context;

  try {
    await ensureWorldBankGridSeeded(env.DB);

    // Fetch all cable lines from D1
    const { results } = await env.DB.prepare(
      'SELECT id, name, line_group, coordinates FROM cable_lines'
    ).all<{ id: number; name: string; line_group: string; coordinates: string }>();

    // Convert rows back to GeoJSON FeatureCollection — only LineStrings, no points/towers
    const hasWbRows = results.some((row) => (row.line_group || '').startsWith(WORLDBANK_GRID_PREFIX));
    const features = results.map((row) => ({
      type: 'Feature',
      properties: {
        name:  row.name  || '',
        group: row.line_group || '',
      },
      geometry: {
        type:        'LineString',
        coordinates: JSON.parse(row.coordinates),
      },
    }));

    if (!hasWbRows) {
      for (const item of WORLDBANK_GRID_SEED) {
        features.push({
          type: 'Feature',
          properties: {
            name: item.name,
            group: item.group,
          },
          geometry: {
            type: 'LineString',
            coordinates: item.coordinates,
          },
        });
      }
    }

    const geojson = {
      type:     'FeatureCollection',
      features,
    };

    return new Response(JSON.stringify(geojson), {
      headers: {
        'Content-Type': 'application/json',
        // Cache for 1 hour on the CDN since this data rarely changes
        'Cache-Control': 'public, max-age=3600',
      },
    });
  } catch (error) {
    console.error('Failed to fetch cable lines:', error);
    return new Response(JSON.stringify({ error: 'Failed to fetch cable lines' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
