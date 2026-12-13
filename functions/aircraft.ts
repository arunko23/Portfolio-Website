import { AuthEnv, getSessionUser, jsonResponse } from "./_shared/auth";

interface Env extends AuthEnv {
  DB: D1Database;
  // v2track AFF JSON credentials — stored as Cloudflare Pages encrypted secrets:
  //   wrangler pages secret put V2TRACK_USER
  //   wrangler pages secret put V2TRACK_PW
  V2TRACK_USER?: string;
  V2TRACK_PW?: string;
}

interface V2TrackProperties {
  esn?: string;
  unitId?: string;
  v2TripId?: number;
  v2Sequence?: number;
  posTime?: string;
  dataCtrTime?: string;
  alt?: number;
  spd?: number;
  cog?: number;
  rpt?: string;
  src?: string;
  fix?: string;
  v2EventCode?: number;
  v2TxMethod?: string;
  v2NearName?: string;
  v2NearDistance?: string;
  v2NearBearing?: string;
  v2DistTravelled?: string;
  v2PilotName?: string;
}

interface V2TrackFeature {
  type: string;
  geometry?: {
    type?: string;
    coordinates?: number[];
  };
  properties?: V2TrackProperties;
}

interface V2TrackResponse {
  type?: string;
  features?: V2TrackFeature[];
}

interface CursorRow {
  server_host: string;
  last_data_ctr_time: string | null;
  last_polled_at: number | null;
  last_error: string | null;
}

interface PositionRow {
  esn: string;
  unit_id: string;
  v2_trip_id: number;
  v2_sequence: number;
  pos_time: string;
  data_ctr_time: string;
  lat: number;
  lng: number;
  alt: number | null;
  spd: number | null;
  cog: number | null;
  rpt: string | null;
  src: string | null;
  fix: string | null;
  v2_event_code: number | null;
  v2_tx_method: string | null;
  v2_near_name: string | null;
  v2_near_distance: string | null;
  v2_near_bearing: string | null;
  v2_dist_travelled: string | null;
  v2_pilot_name: string | null;
}

const V2TRACK_SERVERS = [
  "api1.v2track.com",
  "api2.v2track.com",
  "api3.v2track.com",
] as const;

const POLL_COOLDOWN_MS = 15_000;
const INITIAL_LOOKBACK_MS = 24 * 60 * 60 * 1000; // 24 hours on first cold start
const MAX_PAGES_PER_SERVER = 3;
const FETCH_TIMEOUT_MS = 8_000;
const HEARTBEAT_ESNS = new Set(["5X200225000995"]);

let tablesEnsured = false;

async function ensureV2TrackTables(db: D1Database): Promise<void> {
  if (tablesEnsured) return;

  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS v2track_cursors (
        server_host        TEXT PRIMARY KEY,
        last_data_ctr_time TEXT,
        last_polled_at     INTEGER DEFAULT 0,
        last_error         TEXT
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS v2track_positions (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        esn               TEXT NOT NULL,
        unit_id           TEXT NOT NULL,
        v2_trip_id        INTEGER NOT NULL DEFAULT 0,
        v2_sequence       INTEGER NOT NULL DEFAULT 0,
        pos_time          TEXT NOT NULL,
        data_ctr_time     TEXT NOT NULL,
        lat               REAL NOT NULL,
        lng               REAL NOT NULL,
        alt               REAL,
        spd               REAL,
        cog               REAL,
        rpt               TEXT,
        src               TEXT,
        fix               TEXT,
        v2_event_code     INTEGER,
        v2_tx_method      TEXT,
        v2_near_name      TEXT,
        v2_near_distance  TEXT,
        v2_near_bearing   TEXT,
        v2_dist_travelled TEXT,
        v2_pilot_name     TEXT,
        created_at        DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `),
    db.prepare(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_v2track_dedup
      ON v2track_positions (esn, v2_trip_id, v2_sequence, pos_time)
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_v2track_unit_time
      ON v2track_positions (esn, pos_time DESC)
    `),
    ...V2TRACK_SERVERS.map((host) =>
      db.prepare(`INSERT OR IGNORE INTO v2track_cursors (server_host) VALUES (?)`).bind(host)
    ),
  ]);

  tablesEnsured = true;
}

/**
 * Poll a single v2track data center independently, advancing its `since`
 * cursor exclusively from `dataCtrTime` (per v2track AFF JSON guidance).
 */
async function pollSingleServer(
  host: string,
  user: string,
  pw: string,
  initialSince: string
): Promise<{
  host: string;
  features: V2TrackFeature[];
  maxDataCtrTime: string | null;
  error: string | null;
}> {
  const collected: V2TrackFeature[] = [];
  let cursor = initialSince;
  let maxDataCtrTime: string | null = null;

  try {
    for (let page = 0; page < MAX_PAGES_PER_SERVER; page++) {
      const url = `https://${host}/AFFJSON/dataJSON.aspx?user=${encodeURIComponent(
        user
      )}&pw=${encodeURIComponent(pw)}&since=${encodeURIComponent(cursor)}`;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

      let res: Response;
      try {
        res = await fetch(url, {
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status} from ${host}`);
      }

      const data = (await res.json()) as V2TrackResponse;
      const features = Array.isArray(data?.features) ? data.features : [];
      if (features.length === 0) break;

      collected.push(...features);

      let pageMaxCtr: string | null = null;
      for (const f of features) {
        const ctr = f?.properties?.dataCtrTime;
        if (ctr && (!pageMaxCtr || ctr > pageMaxCtr)) {
          pageMaxCtr = ctr;
        }
      }

      if (pageMaxCtr && (!maxDataCtrTime || pageMaxCtr > maxDataCtrTime)) {
        maxDataCtrTime = pageMaxCtr;
      }

      // v2track caps each response at 500 features; paginate if full and cursor advanced
      if (features.length < 500 || !pageMaxCtr || pageMaxCtr <= cursor) {
        break;
      }
      cursor = pageMaxCtr;
    }

    return { host, features: collected, maxDataCtrTime, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { host, features: collected, maxDataCtrTime, error: message };
  }
}

function toNumberOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function toStringOrNull(val: unknown): string | null {
  if (val === null || val === undefined || val === "") return null;
  return String(val);
}

async function storeDeduplicatedFeatures(
  db: D1Database,
  features: V2TrackFeature[]
): Promise<number> {
  const uniqueMap = new Map<string, {
    esn: string;
    unitId: string;
    tripId: number;
    seq: number;
    posTime: string;
    dataCtrTime: string;
    lat: number;
    lng: number;
    alt: number | null;
    spd: number | null;
    cog: number | null;
    rpt: string | null;
    src: string | null;
    fix: string | null;
    eventCode: number | null;
    txMethod: string | null;
    nearName: string | null;
    nearDistance: string | null;
    nearBearing: string | null;
    distTravelled: string | null;
    pilotName: string | null;
  }>();

  for (const f of features) {
    const coords = f?.geometry?.coordinates;
    const p = f?.properties;
    if (!coords || coords.length < 2 || !p?.esn || !p?.posTime || !p?.dataCtrTime) {
      continue;
    }

    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
      continue;
    }

    const esn = String(p.esn);
    const unitId = String(p.unitId || esn);
    const tripId = Number.isFinite(Number(p.v2TripId)) ? Number(p.v2TripId) : 0;
    const seq = Number.isFinite(Number(p.v2Sequence)) ? Number(p.v2Sequence) : 0;
    const posTime = String(p.posTime);
    const dedupKey = `${esn}|${tripId}|${seq}|${posTime}`;

    if (uniqueMap.has(dedupKey)) continue;

    uniqueMap.set(dedupKey, {
      esn,
      unitId,
      tripId,
      seq,
      posTime,
      dataCtrTime: String(p.dataCtrTime),
      lat,
      lng,
      alt: toNumberOrNull(p.alt ?? coords[2]),
      spd: toNumberOrNull(p.spd),
      cog: toNumberOrNull(p.cog),
      rpt: toStringOrNull(p.rpt),
      src: toStringOrNull(p.src),
      fix: toStringOrNull(p.fix),
      eventCode: toNumberOrNull(p.v2EventCode),
      txMethod: toStringOrNull(p.v2TxMethod),
      nearName: toStringOrNull(p.v2NearName),
      nearDistance: toStringOrNull(p.v2NearDistance),
      nearBearing: toStringOrNull(p.v2NearBearing),
      distTravelled: toStringOrNull(p.v2DistTravelled),
      pilotName: toStringOrNull(p.v2PilotName),
    });
  }

  const rows = Array.from(uniqueMap.values());
  if (rows.length === 0) return 0;

  const insertSql = `
    INSERT OR IGNORE INTO v2track_positions (
      esn, unit_id, v2_trip_id, v2_sequence, pos_time, data_ctr_time,
      lat, lng, alt, spd, cog, rpt, src, fix,
      v2_event_code, v2_tx_method, v2_near_name, v2_near_distance,
      v2_near_bearing, v2_dist_travelled, v2_pilot_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;

  const CHUNK_SIZE = 80;
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const chunk = rows.slice(i, i + CHUNK_SIZE);
    await db.batch(
      chunk.map((r) =>
        db
          .prepare(insertSql)
          .bind(
            r.esn,
            r.unitId,
            r.tripId,
            r.seq,
            r.posTime,
            r.dataCtrTime,
            r.lat,
            r.lng,
            r.alt,
            r.spd,
            r.cog,
            r.rpt,
            r.src,
            r.fix,
            r.eventCode,
            r.txMethod,
            r.nearName,
            r.nearDistance,
            r.nearBearing,
            r.distTravelled,
            r.pilotName
          )
      )
    );
  }

  return rows.length;
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  try {
    const authUser = await getSessionUser(request, env);
    if (!authUser) {
      return jsonResponse(
        {
          error: "Login required to view live fleet",
          authRequired: true,
          aircraft: [],
          trails: {},
          servers: [],
        },
        401
      );
    }
    if (authUser.role !== "authorizer" && authUser.fleet_access !== 1) {
      return jsonResponse(
        {
          error: "Live fleet access requires authorizer approval",
          accessDenied: true,
          fleetRequested: authUser.fleet_requested === 1,
          aircraft: [],
          trails: {},
          servers: [],
        },
        403
      );
    }

    await ensureV2TrackTables(env.DB);

    const user = env.V2TRACK_USER?.trim();
    const pw = env.V2TRACK_PW?.trim();

    if (!user || !pw) {
      return new Response(
        JSON.stringify({
          configured: false,
          error:
            "v2track credentials are not configured. Set V2TRACK_USER and V2TRACK_PW as Cloudflare Pages secrets.",
          aircraft: [],
          trails: {},
          servers: [],
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }
      );
    }

    const url = new URL(request.url);
    const forcePoll = url.searchParams.get("force") === "1";
    const now = Date.now();

    const { results: cursorRows } = await env.DB.prepare(
      "SELECT server_host, last_data_ctr_time, last_polled_at, last_error FROM v2track_cursors"
    ).all<CursorRow>();

    const cursorByHost = new Map<string, CursorRow>();
    let latestPolledAt = 0;
    for (const row of cursorRows) {
      cursorByHost.set(row.server_host, row);
      if (row.last_polled_at && row.last_polled_at > latestPolledAt) {
        latestPolledAt = row.last_polled_at;
      }
    }

    let polledNow = false;
    if (forcePoll || now - latestPolledAt >= POLL_COOLDOWN_MS) {
      polledNow = true;
      const defaultSince = new Date(now - INITIAL_LOOKBACK_MS).toISOString();

      // Stamp poll time upfront to avoid concurrent stampedes from multiple open browser tabs
      await env.DB.prepare("UPDATE v2track_cursors SET last_polled_at = ?").bind(now).run();

      const results = await Promise.all(
        V2TRACK_SERVERS.map((host) => {
          const existingSince = cursorByHost.get(host)?.last_data_ctr_time;
          return pollSingleServer(host, user, pw, existingSince || defaultSince);
        })
      );

      const allFeatures: V2TrackFeature[] = [];
      const cursorUpdates: D1PreparedStatement[] = [];

      for (const r of results) {
        allFeatures.push(...r.features);
        const prev = cursorByHost.get(r.host)?.last_data_ctr_time || null;
        const nextCursor =
          r.maxDataCtrTime && (!prev || r.maxDataCtrTime > prev)
            ? r.maxDataCtrTime
            : prev;

        cursorUpdates.push(
          env.DB.prepare(
            `UPDATE v2track_cursors
             SET last_data_ctr_time = ?, last_polled_at = ?, last_error = ?
             WHERE server_host = ?`
          ).bind(nextCursor, now, r.error, r.host)
        );
      }

      if (allFeatures.length > 0) {
        await storeDeduplicatedFeatures(env.DB, allFeatures);
      }

      if (cursorUpdates.length > 0) {
        await env.DB.batch(cursorUpdates);
      }

      // Prune telemetry older than 7 days to keep D1 compact
      const pruneBefore = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
      await env.DB.prepare("DELETE FROM v2track_positions WHERE pos_time < ?")
        .bind(pruneBefore)
        .run();
    }

    // Fetch latest position per ESN
    const { results: latestRows } = await env.DB.prepare(`
      SELECT p.*
      FROM v2track_positions p
      INNER JOIN (
        SELECT esn, MAX(pos_time) AS max_pos_time
        FROM v2track_positions
        GROUP BY esn
      ) latest
      ON p.esn = latest.esn AND p.pos_time = latest.max_pos_time
      ORDER BY p.pos_time DESC
    `).all<PositionRow>();

    // Fetch most recent non-null pilot name per ESN/trip (v2track sends v2PilotName on trip start)
    const { results: pilotRows } = await env.DB.prepare(`
      SELECT esn, v2_trip_id, v2_pilot_name
      FROM v2track_positions
      WHERE v2_pilot_name IS NOT NULL AND v2_pilot_name != ''
      ORDER BY pos_time DESC
      LIMIT 50
    `).all<{ esn: string; v2_trip_id: number; v2_pilot_name: string }>();

    const pilotMap = new Map<string, string>();
    for (const row of pilotRows) {
      const tripKey = `${row.esn}|${row.v2_trip_id}`;
      if (!pilotMap.has(tripKey)) pilotMap.set(tripKey, row.v2_pilot_name);
      if (!pilotMap.has(row.esn)) pilotMap.set(row.esn, row.v2_pilot_name);
    }

    // Fetch recent trails (last 6 hours) for GeoJSON LineStrings
    const trailCutoff = new Date(now - 6 * 60 * 60 * 1000).toISOString();
    const { results: trailRows } = await env.DB.prepare(`
      SELECT esn, lng, lat, pos_time
      FROM v2track_positions
      WHERE pos_time >= ?
      ORDER BY esn ASC, pos_time ASC
    `)
      .bind(trailCutoff)
      .all<{ esn: string; lng: number; lat: number; pos_time: string }>();

    const trails: Record<string, [number, number][]> = {};
    for (const t of trailRows) {
      if (!trails[t.esn]) trails[t.esn] = [];
      const arr = trails[t.esn];
      const prev = arr[arr.length - 1];
      // Avoid duplicate consecutive identical coordinates in the trail line
      if (!prev || prev[0] !== t.lng || prev[1] !== t.lat) {
        arr.push([t.lng, t.lat]);
      }
    }
    // Cap trail length per aircraft to keep payload light
    for (const esn of Object.keys(trails)) {
      if (trails[esn].length > 200) {
        trails[esn] = trails[esn].slice(-200);
      }
    }

    const { results: updatedCursors } = await env.DB.prepare(
      "SELECT server_host, last_data_ctr_time, last_polled_at, last_error FROM v2track_cursors ORDER BY server_host ASC"
    ).all<CursorRow>();

    const seenEsn = new Set<string>();
    const aircraft = [];
    for (const r of latestRows) {
      if (seenEsn.has(r.esn)) continue;
      seenEsn.add(r.esn);

      const pilotName =
        r.v2_pilot_name ||
        pilotMap.get(`${r.esn}|${r.v2_trip_id}`) ||
        pilotMap.get(r.esn) ||
        null;

      const isHeartbeat =
        HEARTBEAT_ESNS.has(r.esn) || r.unit_id.toLowerCase().includes("hb");

      aircraft.push({
        esn: r.esn,
        unitId: r.unit_id,
        lat: r.lat,
        lng: r.lng,
        alt: r.alt,
        spd: r.spd,
        cog: r.cog,
        posTime: r.pos_time,
        dataCtrTime: r.data_ctr_time,
        v2TripId: r.v2_trip_id,
        v2Sequence: r.v2_sequence,
        v2TxMethod: r.v2_tx_method,
        v2NearName: r.v2_near_name,
        v2NearDistance: r.v2_near_distance,
        v2NearBearing: r.v2_near_bearing,
        v2PilotName: pilotName,
        isHeartbeat,
      });
    }

    return new Response(
      JSON.stringify({
        configured: true,
        polledNow,
        serverTime: new Date(now).toISOString(),
        aircraft,
        trails,
        servers: updatedCursors,
      }),
      {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    console.error("Failed to fetch live aircraft:", error);
    return new Response(
      JSON.stringify({ error: "Failed to fetch live aircraft" }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }
    );
  }
};
