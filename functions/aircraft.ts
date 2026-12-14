import { AuthEnv, getSessionUser, jsonResponse } from "./_shared/auth";
import {
  CursorRow,
  ensureV2TrackTables,
  pollAndSyncV2Track,
  PositionRow,
} from "./_shared/v2track";

interface Env extends AuthEnv {
  DB: D1Database;
  // v2track AFF JSON credentials — stored as Cloudflare Pages encrypted secrets:
  //   wrangler pages secret put V2TRACK_USER
  //   wrangler pages secret put V2TRACK_PW
  V2TRACK_USER?: string;
  V2TRACK_PW?: string;
}

const HEARTBEAT_ESNS = new Set(["5X200225000995"]);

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

    const syncResult = await pollAndSyncV2Track(env.DB, user, pw, {
      force: forcePoll,
      maxPagesPerServer: 3,
    });
    const now = syncResult.now;
    const polledNow = syncResult.polledNow;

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
