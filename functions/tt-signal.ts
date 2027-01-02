interface Env {
  DB: D1Database;
}

let tableReady = false;

async function ensureRoomsTable(db: D1Database): Promise<void> {
  if (tableReady) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS tt_rooms (
        room TEXT PRIMARY KEY,
        offer TEXT,
        answer TEXT,
        seq INTEGER NOT NULL DEFAULT 0,
        relay_active INTEGER NOT NULL DEFAULT 0,
        relay_sample TEXT,
        relay_ev_in TEXT,
        relay_ev_out TEXT,
        updated_at INTEGER NOT NULL
      )`
    )
    .run();

  // Safely add relay columns to any existing tt_rooms table created by v1
  const { results } = await db.prepare("PRAGMA table_info(tt_rooms)").all<{ name: string }>();
  const cols = new Set((results || []).map((r) => r.name));
  const migrations: [string, string][] = [
    ["relay_active", "INTEGER NOT NULL DEFAULT 0"],
    ["relay_sample", "TEXT"],
    ["relay_ev_in", "TEXT"],
    ["relay_ev_out", "TEXT"],
  ];
  for (const [col, def] of migrations) {
    if (!cols.has(col)) {
      try {
        await db.prepare(`ALTER TABLE tt_rooms ADD COLUMN ${col} ${def}`).run();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.toLowerCase().includes("duplicate column")) throw err;
      }
    }
  }

  tableReady = true;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function normalizeRoom(raw: string | null | undefined): string {
  const clean = (raw || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (/^[A-Z0-9]{4}$/.test(clean)) return `TT-${clean}`;
  return clean.slice(0, 16);
}

/**
 * Same-origin WebRTC signaling + automatic HTTPS relay fallback backed by Cloudflare D1.
 *
 * GET  /tt-signal?ping=1
 * GET  /tt-signal?room=TT-XXXX               -> signaling state { offer, answer, seq, relay_active }
 * GET  /tt-signal?room=TT-XXXX&mode=relay    -> laptop pops latest phone sample + queued events
 * POST /tt-signal { action: 'host',        room, offer }
 * POST /tt-signal { action: 'join',        room, answer }
 * POST /tt-signal { action: 'relay_push',  room, m?, events? }  -> phone pushes motion & receives host events
 * POST /tt-signal { action: 'relay_event', room, ev }           -> laptop queues hit/point/serve event for phone
 */
export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  if (!env.DB) {
    return jsonResponse({ ok: false, error: "DB binding missing" }, 503);
  }

  const url = new URL(request.url);

  if (request.method === "GET") {
    if (url.searchParams.get("ping") === "1") {
      return jsonResponse({ ok: true, mode: "cf-signal-relay" });
    }

    const room = normalizeRoom(url.searchParams.get("room"));
    if (!room) {
      return jsonResponse({ ok: false, error: "Missing room" }, 400);
    }

    try {
      await ensureRoomsTable(env.DB);

      // Laptop relay poll: read phone sample & events, clear consumed events
      if (url.searchParams.get("mode") === "relay") {
        const row = await env.DB.prepare(
          "SELECT relay_active, relay_sample, relay_ev_in, updated_at FROM tt_rooms WHERE room = ?"
        )
          .bind(room)
          .first<{
            relay_active: number;
            relay_sample: string | null;
            relay_ev_in: string | null;
            updated_at: number;
          }>();

        if (!row) return jsonResponse({ ok: false, error: "Room not found" }, 404);

        const events = row.relay_ev_in ? JSON.parse(row.relay_ev_in) : [];
        if (row.relay_ev_in) {
          await env.DB.prepare("UPDATE tt_rooms SET relay_ev_in = NULL WHERE room = ?")
            .bind(room)
            .run();
        }

        return jsonResponse({
          ok: true,
          relay_active: Boolean(row.relay_active),
          sample: row.relay_sample ? JSON.parse(row.relay_sample) : null,
          events,
          updated_at: row.updated_at,
        });
      }

      // Standard WebRTC signaling poll
      const row = await env.DB.prepare(
        "SELECT room, offer, answer, seq, relay_active, updated_at FROM tt_rooms WHERE room = ?"
      )
        .bind(room)
        .first<{
          room: string;
          offer: string | null;
          answer: string | null;
          seq: number;
          relay_active: number;
          updated_at: number;
        }>();

      if (!row) {
        return jsonResponse({ ok: false, error: "Room not found" }, 404);
      }

      return jsonResponse({
        ok: true,
        room: row.room,
        offer: row.offer ? JSON.parse(row.offer) : null,
        answer: row.answer ? JSON.parse(row.answer) : null,
        seq: row.seq,
        relay_active: Boolean(row.relay_active),
        updated_at: row.updated_at,
      });
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : "Read failed" },
        500
      );
    }
  }

  if (request.method === "POST") {
    let body: {
      action?: string;
      room?: string;
      offer?: unknown;
      answer?: unknown;
      m?: unknown;
      events?: unknown[];
      ev?: unknown;
    };
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: "Invalid JSON" }, 400);
    }

    const room = normalizeRoom(body.room);
    if (!room) {
      return jsonResponse({ ok: false, error: "Missing room" }, 400);
    }

    const now = Date.now();
    const cutoff = now - 30 * 60 * 1000;

    try {
      await ensureRoomsTable(env.DB);

      if (body.action === "host" && body.offer) {
        const offerStr = JSON.stringify(body.offer);
        const existing = await env.DB.prepare("SELECT seq FROM tt_rooms WHERE room = ?")
          .bind(room)
          .first<{ seq: number }>();
        const nextSeq = (existing?.seq ?? 0) + 1;

        await env.DB.batch([
          env.DB.prepare(
            `INSERT INTO tt_rooms (room, offer, answer, seq, relay_active, relay_sample, relay_ev_in, relay_ev_out, updated_at)
             VALUES (?, ?, NULL, ?, 0, NULL, NULL, NULL, ?)
             ON CONFLICT(room) DO UPDATE SET
               offer = excluded.offer,
               answer = NULL,
               seq = excluded.seq,
               relay_active = 0,
               relay_sample = NULL,
               relay_ev_in = NULL,
               relay_ev_out = NULL,
               updated_at = excluded.updated_at`
          ).bind(room, offerStr, nextSeq, now),
          env.DB.prepare("DELETE FROM tt_rooms WHERE updated_at < ?").bind(cutoff),
        ]);

        return jsonResponse({ ok: true, room, seq: nextSeq });
      }

      if (body.action === "join" && body.answer) {
        const answerStr = JSON.stringify(body.answer);
        await env.DB.prepare("UPDATE tt_rooms SET answer = ?, updated_at = ? WHERE room = ?")
          .bind(answerStr, now, room)
          .run();
        return jsonResponse({ ok: true, room });
      }

      // Phone -> Cloudflare Relay -> Laptop (returns any pending host events in the SAME response!)
      if (body.action === "relay_push") {
        const row = await env.DB.prepare(
          "SELECT relay_ev_in, relay_ev_out FROM tt_rooms WHERE room = ?"
        )
          .bind(room)
          .first<{ relay_ev_in: string | null; relay_ev_out: string | null }>();

        if (!row) return jsonResponse({ ok: false, error: "Room not found" }, 404);

        const outEvents = row.relay_ev_out ? JSON.parse(row.relay_ev_out) : [];

        let nextInStr = row.relay_ev_in;
        if (Array.isArray(body.events) && body.events.length > 0) {
          const prevIn = row.relay_ev_in ? JSON.parse(row.relay_ev_in) : [];
          nextInStr = JSON.stringify([...prevIn, ...body.events].slice(-12));
        }

        const sampleStr = body.m ? JSON.stringify(body.m) : null;
        if (sampleStr !== null) {
          await env.DB.prepare(
            "UPDATE tt_rooms SET relay_active = 1, relay_sample = ?, relay_ev_in = ?, relay_ev_out = NULL, updated_at = ? WHERE room = ?"
          )
            .bind(sampleStr, nextInStr, now, room)
            .run();
        } else {
          await env.DB.prepare(
            "UPDATE tt_rooms SET relay_active = 1, relay_ev_in = ?, relay_ev_out = NULL, updated_at = ? WHERE room = ?"
          )
            .bind(nextInStr, now, room)
            .run();
        }

        return jsonResponse({ ok: true, events: outEvents });
      }

      // Laptop -> Cloudflare Relay -> Phone (hit vibration, point, serve)
      if (body.action === "relay_event" && body.ev) {
        const row = await env.DB.prepare("SELECT relay_ev_out FROM tt_rooms WHERE room = ?")
          .bind(room)
          .first<{ relay_ev_out: string | null }>();
        if (!row) return jsonResponse({ ok: false, error: "Room not found" }, 404);

        const prevOut = row.relay_ev_out ? JSON.parse(row.relay_ev_out) : [];
        const nextOut = JSON.stringify([...prevOut, body.ev].slice(-12));
        await env.DB.prepare("UPDATE tt_rooms SET relay_ev_out = ?, updated_at = ? WHERE room = ?")
          .bind(nextOut, now, room)
          .run();
        return jsonResponse({ ok: true });
      }

      if (body.action === "clear") {
        await env.DB.prepare(
          "UPDATE tt_rooms SET answer = NULL, relay_active = 0, updated_at = ? WHERE room = ?"
        )
          .bind(now, room)
          .run();
        return jsonResponse({ ok: true, room });
      }

      return jsonResponse({ ok: false, error: "Unknown action" }, 400);
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : "Write failed" },
        500
      );
    }
  }

  return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
};
