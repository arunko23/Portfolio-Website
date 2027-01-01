import { AuthEnv, getSessionUser, jsonResponse } from "./_shared/auth";
import {
  cleanPilotName,
  CursorRow,
  ensureV2TrackTables,
  getLatestAircraftPositions,
  getRecentAircraftTrails,
  loadPilotOverrides,
  pilotOverrideKey,
  pollAndSyncV2Track,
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
      sinceOverride: forcePoll
        ? new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
        : undefined,
      maxPagesPerServer: forcePoll ? 4 : 3,
    });
    const now = syncResult.now;
    const polledNow = syncResult.polledNow;

    // Fetch latest position + cached pilot per ESN from tiny v2track_latest table (no full-table scan)
    const latestRows = await getLatestAircraftPositions(env.DB);
    const pilotOverrides = await loadPilotOverrides(
      env.DB,
      latestRows.map((r) => r.esn)
    );

    // Fetch recent trails (last 6 hours) from compact v2track_trails snapshot table (no v2track_positions scan)
    const trails = await getRecentAircraftTrails(env.DB, now);

    const { results: updatedCursors } = await env.DB.prepare(
      "SELECT server_host, last_data_ctr_time, last_polled_at, last_error FROM v2track_cursors ORDER BY server_host ASC"
    ).all<CursorRow>();

    const seenEsn = new Set<string>();
    const aircraft = [];
    for (const r of latestRows) {
      if (seenEsn.has(r.esn)) continue;
      seenEsn.add(r.esn);

      const overridePilot =
        r.v2_trip_id > 0
          ? pilotOverrides.get(pilotOverrideKey(r.esn, r.v2_trip_id)) || null
          : null;
      const pilotName =
        overridePilot ||
        cleanPilotName(r.v2_pilot_name) ||
        (r.last_pilot_trip_id !== null && r.last_pilot_trip_id === r.v2_trip_id
          ? cleanPilotName(r.last_pilot_name)
          : null) ||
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
