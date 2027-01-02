interface Env {
  CF_TURN_TOKEN_ID?: string;
  CF_TURN_API_TOKEN?: string;
  METERED_DOMAIN?: string;
  METERED_API_KEY?: string;
  METERED_TURN_USER?: string;
  METERED_TURN_PASS?: string;
  METERED_TURN_HOST?: string;
}

const DEFAULT_STUN = [
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.l.google.com:19302" },
];

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Returns WebRTC iceServers for Night Market Blade.
 * Supports optional free Cloudflare Realtime TURN or Metered.ca TURN secrets
 * (never hardcodes credentials in Git). Falls back cleanly to fast STUN.
 *
 * Cloudflare secrets (either pair):
 *   CF_TURN_TOKEN_ID + CF_TURN_API_TOKEN   (Cloudflare Realtime/Calls TURN - 1TB/mo free)
 *   METERED_DOMAIN   + METERED_API_KEY     (Metered.ca TURN - 20GB/mo free)
 */
export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  try {
    if (env.CF_TURN_TOKEN_ID && env.CF_TURN_API_TOKEN) {
      const r = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.CF_TURN_TOKEN_ID)}/credentials/generate`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.CF_TURN_API_TOKEN}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ ttl: 86400 }),
        }
      );
      if (r.ok) {
        const data = (await r.json()) as { iceServers?: RTCIceServer | RTCIceServer[] };
        if (data.iceServers) {
          const servers = Array.isArray(data.iceServers) ? data.iceServers : [data.iceServers];
          return json({ ok: true, turn: true, provider: "cloudflare", iceServers: [...DEFAULT_STUN, ...servers] });
        }
      }
    }

    if (env.METERED_TURN_USER && env.METERED_TURN_PASS) {
      const host = (env.METERED_TURN_HOST || "global.relay.metered.ca").trim();
      const username = env.METERED_TURN_USER.trim();
      const credential = env.METERED_TURN_PASS.trim();
      return json({
        ok: true,
        turn: true,
        provider: "metered",
        iceServers: [
          ...DEFAULT_STUN,
          { urls: "stun:stun.relay.metered.ca:80" },
          { urls: `turn:${host}:80`, username, credential },
          { urls: `turn:${host}:80?transport=tcp`, username, credential },
          { urls: `turn:${host}:443`, username, credential },
          { urls: `turns:${host}:443?transport=tcp`, username, credential },
        ],
      });
    }

    if (env.METERED_DOMAIN && env.METERED_API_KEY) {
      const domain = env.METERED_DOMAIN.replace(/^https?:\/\//, "").replace(/\/+$/, "");
      const r = await fetch(
        `https://${domain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(env.METERED_API_KEY)}`
      );
      if (r.ok) {
        const servers = (await r.json()) as RTCIceServer[];
        if (Array.isArray(servers) && servers.length > 0) {
          return json({ ok: true, turn: true, provider: "metered", iceServers: [...DEFAULT_STUN, ...servers] });
        }
      }
    }
  } catch {
    // fall back to STUN
  }

  return json({ ok: true, turn: false, provider: "stun-only", iceServers: DEFAULT_STUN });
};
