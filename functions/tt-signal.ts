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
        updated_at INTEGER NOT NULL
      )`
    )
    .run();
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
 * Lightweight same-origin WebRTC signaling relay backed by Cloudflare D1.
 * Removes dependency on public 0.peerjs.com signaling servers when hosted on Cloudflare Pages.
 *
 * GET  /tt-signal?ping=1
 * GET  /tt-signal?room=TT-XXXX          -> returns { room, offer, answer, seq, updated_at }
 * POST /tt-signal { action: 'host',   room, offer }
 * POST /tt-signal { action: 'join',   room, answer, seq }
 * POST /tt-signal { action: 'clear',  room }
 */
export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env } = context;

  if (!env.DB) {
    return jsonResponse({ ok: false, error: "DB binding missing" }, 503);
  }

  const url = new URL(request.url);

  if (request.method === "GET") {
    if (url.searchParams.get("ping") === "1") {
      return jsonResponse({ ok: true, mode: "cf-signal" });
    }

    const room = normalizeRoom(url.searchParams.get("room"));
    if (!room) {
      return jsonResponse({ ok: false, error: "Missing room" }, 400);
    }

    try {
      await ensureRoomsTable(env.DB);
      const row = await env.DB.prepare(
        "SELECT room, offer, answer, seq, updated_at FROM tt_rooms WHERE room = ?"
      )
        .bind(room)
        .first<{
          room: string;
          offer: string | null;
          answer: string | null;
          seq: number;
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
      seq?: number;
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
    const cutoff = now - 30 * 60 * 1000; // prune rooms older than 30 min

    try {
      await ensureRoomsTable(env.DB);

      if (body.action === "host" && body.offer) {
        const offerStr = JSON.stringify(body.offer);
        const existing = await env.DB.prepare(
          "SELECT seq FROM tt_rooms WHERE room = ?"
        )
          .bind(room)
          .first<{ seq: number }>();
        const nextSeq = (existing?.seq ?? 0) + 1;

        await env.DB.batch([
          env.DB.prepare(
            `INSERT INTO tt_rooms (room, offer, answer, seq, updated_at)
             VALUES (?, ?, NULL, ?, ?)
             ON CONFLICT(room) DO UPDATE SET
               offer = excluded.offer,
               answer = NULL,
               seq = excluded.seq,
               updated_at = excluded.updated_at`
          ).bind(room, offerStr, nextSeq, now),
          env.DB.prepare("DELETE FROM tt_rooms WHERE updated_at < ?").bind(cutoff),
        ]);

        return jsonResponse({ ok: true, room, seq: nextSeq });
      }

      if (body.action === "join" && body.answer) {
        const answerStr = JSON.stringify(body.answer);
        await env.DB.prepare(
          "UPDATE tt_rooms SET answer = ?, updated_at = ? WHERE room = ?"
        )
          .bind(answerStr, now, room)
          .run();
        return jsonResponse({ ok: true, room });
      }

      if (body.action === "clear") {
        await env.DB.prepare(
          "UPDATE tt_rooms SET answer = NULL, updated_at = ? WHERE room = ?"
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
