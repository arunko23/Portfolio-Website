import { OSM_GRID_PREFIX, OSM_GRID_SEED } from './_shared/osm-grid';
import { type CableSeedRow, WORLDBANK_GRID_PREFIX, WORLDBANK_GRID_SEED } from './_shared/worldbank-grid';

interface Env {
  DB: D1Database;
}

const ensuredPrefixes = new Set<string>();

async function ensureSeeded(
  db: D1Database,
  prefix: string,
  rows: CableSeedRow[],
  batchSize: number = 50
): Promise<void> {
  if (ensuredPrefixes.has(prefix)) return;
  try {
    const row = await db
      .prepare('SELECT COUNT(*) AS cnt FROM cable_lines WHERE line_group LIKE ?')
      .bind(`${prefix}%`)
      .first<{ cnt: number }>();

    if (!row || Number(row.cnt) === 0) {
      const sql =
        'INSERT INTO cable_lines (name, line_group, coordinates) SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM cable_lines WHERE name = ? AND line_group = ?)';
      for (let i = 0; i < rows.length; i += batchSize) {
        const chunk = rows.slice(i, i + batchSize);
        await db.batch(
          chunk.map((item) =>
            db.prepare(sql).bind(item.name, item.group, JSON.stringify(item.coordinates), item.name, item.group)
          )
        );
      }
    }
    ensuredPrefixes.add(prefix);
  } catch (err) {
    console.warn(`Cable seed skipped for ${prefix}:`, err);
  }
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const { env } = context;

  try {
    await ensureSeeded(env.DB, WORLDBANK_GRID_PREFIX, WORLDBANK_GRID_SEED, 25);
    await ensureSeeded(env.DB, OSM_GRID_PREFIX, OSM_GRID_SEED, 50);

    // Fetch all cable lines from D1
    const { results } = await env.DB.prepare(
      'SELECT id, name, line_group, coordinates FROM cable_lines'
    ).all<{ id: number; name: string; line_group: string; coordinates: string }>();

    // Convert rows back to GeoJSON FeatureCollection — only LineStrings, no points/towers
    const hasWbRows = results.some((row) => (row.line_group || '').startsWith(WORLDBANK_GRID_PREFIX));
    const hasOsmRows = results.some((row) => (row.line_group || '').startsWith(OSM_GRID_PREFIX));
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
          properties: { name: item.name, group: item.group },
          geometry: { type: 'LineString', coordinates: item.coordinates },
        });
      }
    }

    if (!hasOsmRows) {
      for (const item of OSM_GRID_SEED) {
        features.push({
          type: 'Feature',
          properties: { name: item.name, group: item.group },
          geometry: { type: 'LineString', coordinates: item.coordinates },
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
        // Cache for 5 minutes so updates appear promptly while staying fast
        'Cache-Control': 'public, max-age=300',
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
