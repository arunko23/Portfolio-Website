import { errorResponse, jsonResponse } from "./_shared/auth";

// Bounding box covering all of Nepal plus wide surrounding airspace
// in India (south/west/east), Tibet/China (north), Bhutan, and Bangladesh.
const BOUNDS = {
  lamin: 23.0,
  lamax: 33.5,
  lomin: 75.5,
  lomax: 93.0,
};

// 4 overlapping 250 NM (~463 km) circles covering Nepal + surrounding border regions (N/S/E/W).
const QUERY_CIRCLES = [
  { name: "west", lat: 28.0, lon: 79.5, dist: 250 },
  { name: "center", lat: 27.9, lon: 84.3, dist: 250 },
  { name: "east", lat: 27.0, lon: 88.8, dist: 250 },
  { name: "north", lat: 30.5, lon: 84.3, dist: 250 },
] as const;

// Approximate Nepal border polygon [lng, lat] for counting aircraft over Nepal.
const NEPAL_POLYGON: ReadonlyArray<readonly [number, number]> = [
  [80.06, 30.18],
  [81.03, 30.42],
  [82.12, 29.88],
  [83.15, 29.40],
  [84.08, 29.32],
  [85.20, 28.60],
  [86.10, 28.20],
  [87.10, 27.95],
  [88.17, 27.82],
  [88.20, 26.78],
  [87.45, 26.36],
  [85.95, 26.64],
  [84.50, 27.08],
  [83.25, 27.45],
  [81.62, 27.92],
  [80.08, 28.85],
];

const CACHE_TTL_SECONDS = 20;
const OPENSKY_CACHE_TTL_SECONDS = 90; // 3 credits/call -> ~2,880 credits/day max (safely under 4,000/day free tier)
const OPENSKY_FORCE_MIN_AGE_MS = 30_000;
const FETCH_TIMEOUT_MS = 4_000;
const OPENSKY_TIMEOUT_MS = 6_000;
const OPENSKY_TOKEN_URL =
  "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";

interface TrafficEnv {
  // OpenSky OAuth2 client credentials — stored as Cloudflare Pages encrypted secrets:
  //   wrangler pages secret put OPENSKY_CLIENT_ID
  //   wrangler pages secret put OPENSKY_CLIENT_SECRET
  OPENSKY_CLIENT_ID?: string;
  OPENSKY_CLIENT_SECRET?: string;
}

let cachedOpenSkyToken: { clientId: string; token: string; expiresAtMs: number } | null = null;
let openSkyTokenInFlight: Promise<string> | null = null;

interface ReadSbAircraft {
  hex?: string;
  flight?: string;
  r?: string;
  t?: string;
  desc?: string;
  alt_baro?: number | string | null;
  alt_geom?: number | string | null;
  gs?: number | null;
  track?: number | null;
  baro_rate?: number | null;
  geom_rate?: number | null;
  squawk?: string | null;
  category?: string | null;
  lat?: number | null;
  lon?: number | null;
  seen_pos?: number | null;
  seen?: number | null;
  type?: string | null;
}

interface TrafficAircraft {
  hex: string;
  callsign: string;
  registration: string | null;
  typeCode: string | null;
  category: string | null;
  isHelicopter: boolean;
  lat: number;
  lng: number;
  altFt: number | null;
  onGround: boolean;
  speedKt: number | null;
  track: number | null;
  verticalRateFpm: number | null;
  squawk: string | null;
  originCountry: string | null;
  inNepal: boolean;
  seenSec: number | null;
  source: string;
}

function isInNepalPolygon(lat: number, lng: number): boolean {
  let inside = false;
  for (let i = 0, j = NEPAL_POLYGON.length - 1; i < NEPAL_POLYGON.length; j = i++) {
    const xi = NEPAL_POLYGON[i][0];
    const yi = NEPAL_POLYGON[i][1];
    const xj = NEPAL_POLYGON[j][0];
    const yj = NEPAL_POLYGON[j][1];
    const intersect =
      yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function inBounds(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= BOUNDS.lamin &&
    lat <= BOUNDS.lamax &&
    lng >= BOUNDS.lomin &&
    lng <= BOUNDS.lomax
  );
}

async function fetchJsonWithTimeout(
  url: string,
  options: { timeoutMs?: number; headers?: Record<string, string>; method?: string; body?: string } = {}
): Promise<{ status: number; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: options.method ?? "GET",
      body: options.body,
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "MapLocate-Nepal-LiveTraffic/1.0",
        ...options.headers,
      },
    });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    return { status: res.status, data: await res.json() };
  } finally {
    clearTimeout(timer);
  }
}

function normalizeReadSbItem(item: ReadSbAircraft, source: string): TrafficAircraft | null {
  const hex = typeof item.hex === "string" ? item.hex.trim().toLowerCase() : "";
  if (!hex) return null;

  const lat = Number(item.lat);
  const lng = Number(item.lon);
  if (!inBounds(lat, lng)) return null;

  const onGround =
    item.alt_baro === "ground" ||
    item.alt_geom === "ground" ||
    (typeof item.alt_baro === "number" && item.alt_baro <= 0 && (item.gs ?? 0) < 40);

  let altFt: number | null = null;
  if (typeof item.alt_baro === "number" && Number.isFinite(item.alt_baro)) {
    altFt = Math.round(item.alt_baro);
  } else if (typeof item.alt_geom === "number" && Number.isFinite(item.alt_geom)) {
    altFt = Math.round(item.alt_geom);
  } else if (onGround) {
    altFt = 0;
  }

  const speedKt =
    typeof item.gs === "number" && Number.isFinite(item.gs) ? Math.round(item.gs) : null;
  const track =
    typeof item.track === "number" && Number.isFinite(item.track)
      ? Math.round(((item.track % 360) + 360) % 360)
      : null;
  const rawRate =
    typeof item.baro_rate === "number"
      ? item.baro_rate
      : typeof item.geom_rate === "number"
        ? item.geom_rate
        : null;
  const verticalRateFpm = rawRate != null && Number.isFinite(rawRate) ? Math.round(rawRate) : null;

  const callsign = typeof item.flight === "string" ? item.flight.trim() : "";
  const registration = typeof item.r === "string" && item.r.trim() ? item.r.trim() : null;
  const typeCode = typeof item.t === "string" && item.t.trim() ? item.t.trim() : null;
  const category =
    typeof item.category === "string" && item.category.trim() ? item.category.trim() : null;
  const isHelicopter =
    category === "A7" ||
    (typeCode != null && /^(H\d|AS35|AS50|B06|B407|B412|B429|EC\d\d|H1\d\d|H2\d\d|MI8|MI17|S76|AW1\d\d|R44|R66)/i.test(typeCode));

  const seenSec =
    typeof item.seen_pos === "number" && Number.isFinite(item.seen_pos)
      ? Math.round(item.seen_pos)
      : typeof item.seen === "number" && Number.isFinite(item.seen)
        ? Math.round(item.seen)
        : null;

  return {
    hex,
    callsign: callsign || registration || hex.toUpperCase(),
    registration,
    typeCode,
    category,
    isHelicopter,
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
    altFt,
    onGround,
    speedKt,
    track,
    verticalRateFpm,
    squawk: typeof item.squawk === "string" && item.squawk.trim() ? item.squawk.trim() : null,
    originCountry: null,
    inNepal: isInNepalPolygon(lat, lng),
    seenSec,
    source,
  };
}

function normalizeOpenSkyState(row: unknown[], nowEpochSec: number): TrafficAircraft | null {
  if (!Array.isArray(row) || row.length < 11) return null;
  const hex = typeof row[0] === "string" ? row[0].trim().toLowerCase() : "";
  if (!hex) return null;

  const lng = Number(row[5]);
  const lat = Number(row[6]);
  if (!inBounds(lat, lng)) return null;

  const onGround = Boolean(row[8]);
  const baroAltM = typeof row[7] === "number" && Number.isFinite(row[7]) ? row[7] : null;
  const geoAltM = typeof row[13] === "number" && Number.isFinite(row[13]) ? row[13] : null;
  const altM = baroAltM ?? geoAltM;
  const altFt = onGround ? 0 : altM != null ? Math.round(altM * 3.28084) : null;

  const velMs = typeof row[9] === "number" && Number.isFinite(row[9]) ? row[9] : null;
  const speedKt = velMs != null ? Math.round(velMs * 1.94384) : null;
  const track =
    typeof row[10] === "number" && Number.isFinite(row[10])
      ? Math.round(((row[10] % 360) + 360) % 360)
      : null;
  const vrMs = typeof row[11] === "number" && Number.isFinite(row[11]) ? row[11] : null;
  const verticalRateFpm = vrMs != null ? Math.round(vrMs * 196.85) : null;

  const callsign = typeof row[1] === "string" ? row[1].trim() : "";
  const originCountry = typeof row[2] === "string" && row[2].trim() ? row[2].trim() : null;
  const lastPosSec =
    typeof row[3] === "number" && Number.isFinite(row[3])
      ? row[3]
      : typeof row[4] === "number" && Number.isFinite(row[4])
        ? row[4]
        : null;
  const seenSec = lastPosSec != null ? Math.max(0, Math.round(nowEpochSec - lastPosSec)) : null;
  const squawk = typeof row[14] === "string" && row[14].trim() ? row[14].trim() : null;
  const rawCategory = row.length > 17 && typeof row[17] === "number" ? row[17] : null;
  const isHelicopter = rawCategory === 8;

  return {
    hex,
    callsign: callsign || hex.toUpperCase(),
    registration: null,
    typeCode: null,
    category: isHelicopter ? "A7" : null,
    isHelicopter,
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
    altFt,
    onGround,
    speedKt,
    track,
    verticalRateFpm,
    squawk,
    originCountry,
    inNepal: isInNepalPolygon(lat, lng),
    seenSec,
    source: "opensky",
  };
}

function mergeAircraft(map: Map<string, TrafficAircraft>, ac: TrafficAircraft) {
  const existing = map.get(ac.hex);
  if (!existing) {
    map.set(ac.hex, ac);
    return;
  }

  // Prefer the fresher position; keep richer metadata (type, registration, country, squawk).
  const existingSeen = existing.seenSec ?? 9999;
  const incomingSeen = ac.seenSec ?? 9999;
  const primary = incomingSeen < existingSeen ? ac : existing;
  const secondary = primary === ac ? existing : ac;

  const mergedSources = new Set(
    `${existing.source},${ac.source}`.split(",").map((s) => s.trim()).filter(Boolean)
  );

  map.set(ac.hex, {
    hex: primary.hex,
    callsign:
      primary.callsign && primary.callsign !== primary.hex.toUpperCase()
        ? primary.callsign
        : secondary.callsign,
    registration: primary.registration || secondary.registration,
    typeCode: primary.typeCode || secondary.typeCode,
    category: primary.category || secondary.category,
    isHelicopter: primary.isHelicopter || secondary.isHelicopter,
    lat: primary.lat,
    lng: primary.lng,
    altFt: primary.altFt ?? secondary.altFt,
    onGround: primary.altFt != null ? primary.onGround : secondary.onGround,
    speedKt: primary.speedKt ?? secondary.speedKt,
    track: primary.track ?? secondary.track,
    verticalRateFpm: primary.verticalRateFpm ?? secondary.verticalRateFpm,
    squawk: primary.squawk || secondary.squawk,
    originCountry: primary.originCountry || secondary.originCountry,
    inNepal: primary.inNepal,
    seenSec: Math.min(existingSeen, incomingSeen) < 9999 ? Math.min(existingSeen, incomingSeen) : null,
    source: Array.from(mergedSources).join("+"),
  });
}

async function fetchAdsbLol(): Promise<{ ok: boolean; items: TrafficAircraft[]; error?: string }> {
  const settled = await Promise.allSettled(
    QUERY_CIRCLES.map((c) =>
      fetchJsonWithTimeout(`https://api.adsb.lol/v2/point/${c.lat}/${c.lon}/${c.dist}`)
    )
  );
  let ok = false;
  let firstErr: string | undefined;
  const items: TrafficAircraft[] = [];
  for (const res of settled) {
    if (res.status !== "fulfilled") {
      if (!firstErr) firstErr = res.reason instanceof Error ? res.reason.message : String(res.reason);
      continue;
    }
    ok = true;
    const payload = res.value.data as { ac?: ReadSbAircraft[] };
    if (Array.isArray(payload?.ac)) {
      for (const ac of payload.ac) {
        const norm = normalizeReadSbItem(ac, "adsb.lol");
        if (norm) items.push(norm);
      }
    }
  }
  return { ok, items, error: ok ? undefined : firstErr };
}

async function fetchAdsbFiCircle(lat: number, lon: number, dist: number): Promise<{ ok: boolean; items: TrafficAircraft[]; error?: string }> {
  try {
    const { data } = await fetchJsonWithTimeout(
      `https://opendata.adsb.fi/api/v3/lat/${lat}/lon/${lon}/dist/${dist}`
    );
    const payload = data as { ac?: ReadSbAircraft[] };
    const items: TrafficAircraft[] = [];
    if (Array.isArray(payload?.ac)) {
      for (const ac of payload.ac) {
        const norm = normalizeReadSbItem(ac, "adsb.fi");
        if (norm) items.push(norm);
      }
    }
    return { ok: true, items };
  } catch (err) {
    return { ok: false, items: [], error: err instanceof Error ? err.message : String(err) };
  }
}

async function getOpenSkyAccessToken(clientId: string, clientSecret: string): Promise<string> {
  const now = Date.now();
  if (
    cachedOpenSkyToken &&
    cachedOpenSkyToken.clientId === clientId &&
    cachedOpenSkyToken.expiresAtMs - 60_000 > now
  ) {
    return cachedOpenSkyToken.token;
  }

  if (openSkyTokenInFlight) {
    return openSkyTokenInFlight;
  }

  openSkyTokenInFlight = (async () => {
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
    }).toString();

    const { data } = await fetchJsonWithTimeout(OPENSKY_TOKEN_URL, {
      method: "POST",
      timeoutMs: OPENSKY_TIMEOUT_MS,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });

    const tokenPayload = data as { access_token?: string; expires_in?: number };
    if (!tokenPayload?.access_token) {
      throw new Error("OpenSky token response missing access_token");
    }

    const ttlMs =
      typeof tokenPayload.expires_in === "number" && tokenPayload.expires_in > 120
        ? tokenPayload.expires_in * 1000
        : 25 * 60 * 1000;

    cachedOpenSkyToken = {
      clientId,
      token: tokenPayload.access_token,
      expiresAtMs: Date.now() + ttlMs,
    };

    return tokenPayload.access_token;
  })().finally(() => {
    openSkyTokenInFlight = null;
  });

  return openSkyTokenInFlight;
}

async function fetchOpenSky(
  credentials?: { clientId: string; clientSecret: string }
): Promise<{ ok: boolean; items: TrafficAircraft[]; error?: string }> {
  const url = `https://opensky-network.org/api/states/all?lamin=${BOUNDS.lamin}&lomin=${BOUNDS.lomin}&lamax=${BOUNDS.lamax}&lomax=${BOUNDS.lomax}&extended=1`;

  const requestOnce = async (retryOn401: boolean): Promise<{ data: unknown }> => {
    const headers: Record<string, string> = {};
    if (credentials) {
      const token = await getOpenSkyAccessToken(credentials.clientId, credentials.clientSecret);
      headers.Authorization = `Bearer ${token}`;
    }

    try {
      return await fetchJsonWithTimeout(url, { timeoutMs: OPENSKY_TIMEOUT_MS, headers });
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (credentials && retryOn401 && status === 401) {
        cachedOpenSkyToken = null;
        return requestOnce(false);
      }
      throw err;
    }
  };

  try {
    const { data } = await requestOnce(true);
    const payload = data as {
      time?: number;
      states?: unknown[][];
    };
    const nowEpochSec =
      typeof payload?.time === "number" ? payload.time : Math.floor(Date.now() / 1000);
    const items: TrafficAircraft[] = [];
    if (Array.isArray(payload?.states)) {
      for (const row of payload.states) {
        const norm = normalizeOpenSkyState(row, nowEpochSec);
        if (norm) items.push(norm);
      }
    }
    return { ok: true, items };
  } catch (err) {
    return { ok: false, items: [], error: err instanceof Error ? err.message : String(err) };
  }
}

async function fetchOpenSkyCached(
  requestUrl: string,
  cache: Cache | undefined,
  waitUntil: (promise: Promise<unknown>) => void,
  credentials: { clientId: string; clientSecret: string },
  forceRefresh: boolean
): Promise<{ ok: boolean; items: TrafficAircraft[]; error?: string }> {
  const osCacheUrl = new URL(requestUrl);
  osCacheUrl.search = "?v=opensky-v1";
  const osCacheKey = new Request(osCacheUrl.toString(), { method: "GET" });

  let staleItems: TrafficAircraft[] | null = null;
  if (cache) {
    const cachedRes = await cache.match(osCacheKey);
    if (cachedRes) {
      try {
        const body = (await cachedRes.json()) as { cachedAt?: number; items?: TrafficAircraft[] };
        if (Array.isArray(body?.items)) {
          staleItems = body.items;
          const ageMs = typeof body.cachedAt === "number" ? Date.now() - body.cachedAt : Infinity;
          if ((!forceRefresh && ageMs < OPENSKY_CACHE_TTL_SECONDS * 1000) || (forceRefresh && ageMs < OPENSKY_FORCE_MIN_AGE_MS)) {
            return { ok: true, items: body.items };
          }
        }
      } catch {
        // Ignore malformed cache entry and refetch.
      }
    }
  }

  const liveRes = await fetchOpenSky(credentials);
  if (liveRes.ok) {
    if (cache) {
      const cacheRes = jsonResponse(
        { cachedAt: Date.now(), items: liveRes.items },
        200,
        { "Cache-Control": `public, max-age=${OPENSKY_CACHE_TTL_SECONDS}, s-maxage=${OPENSKY_CACHE_TTL_SECONDS}` }
      );
      waitUntil(cache.put(osCacheKey, cacheRes));
    }
    return liveRes;
  }

  if (staleItems) {
    return { ok: true, items: staleItems, error: liveRes.error };
  }
  return liveRes;
}

export const onRequestGet: PagesFunction<TrafficEnv> = async (context) => {
  const { request, env } = context;

  try {
    const url = new URL(request.url);
    const forceRefresh = url.searchParams.get("refresh") === "1";

    // Edge cache for 20s to keep live updates crisp while avoiding upstream rate limits.
    const cacheUrl = new URL(request.url);
    cacheUrl.search = "?v=4";
    const cacheKey = new Request(cacheUrl.toString(), { method: "GET" });
    const cache = (caches as unknown as { default?: Cache }).default;

    const cached = cache ? await cache.match(cacheKey) : undefined;
    if (!forceRefresh && cached) {
      return cached;
    }

    const openSkyClientId = env.OPENSKY_CLIENT_ID?.trim();
    const openSkyClientSecret = env.OPENSKY_CLIENT_SECRET?.trim();
    const openSkyCreds =
      openSkyClientId && openSkyClientSecret
        ? { clientId: openSkyClientId, clientSecret: openSkyClientSecret }
        : undefined;

    // Fetch adsb.lol (4 parallel calls) and, when OAuth2 credentials are configured,
    // authenticated OpenSky (1 cached call = max 5 concurrent fetches, under Cloudflare's 6 limit).
    const [lolRes, osPrimaryRes] = await Promise.all([
      fetchAdsbLol(),
      openSkyCreds
        ? fetchOpenSkyCached(request.url, cache, (p) => context.waitUntil(p), openSkyCreds, forceRefresh)
        : Promise.resolve(null),
    ]);

    const merged = new Map<string, TrafficAircraft>();
    const activeSources: string[] = [];
    const feedErrors: Record<string, string> = {};

    if (lolRes.ok) {
      activeSources.push("adsb.lol");
      for (const ac of lolRes.items) mergeAircraft(merged, ac);
    } else if (lolRes.error) {
      feedErrors["adsb.lol"] = lolRes.error;
    }

    if (osPrimaryRes) {
      if (osPrimaryRes.ok) {
        activeSources.push("opensky");
        for (const ac of osPrimaryRes.items) mergeAircraft(merged, ac);
      }
      if (osPrimaryRes.error) {
        feedErrors["opensky"] = osPrimaryRes.error;
      }
    }

    // Fallback to adsb.fi (and anonymous OpenSky only if credentials weren't set) if primary feeds failed.
    if (activeSources.length === 0) {
      const [fiCenter, osFallbackRes] = await Promise.all([
        fetchAdsbFiCircle(27.9, 84.3, 250),
        openSkyCreds ? Promise.resolve(null) : fetchOpenSky(),
      ]);
      if (fiCenter.ok) {
        activeSources.push("adsb.fi");
        for (const ac of fiCenter.items) mergeAircraft(merged, ac);
      } else if (fiCenter.error) {
        feedErrors["adsb.fi"] = fiCenter.error;
      }
      if (osFallbackRes) {
        if (osFallbackRes.ok) {
          activeSources.push("opensky");
          for (const ac of osFallbackRes.items) mergeAircraft(merged, ac);
        } else if (osFallbackRes.error) {
          feedErrors["opensky"] = osFallbackRes.error;
        }
      }
    }

    // Serve stale cached payload instead of 502 if all live feeds briefly blip.
    if (activeSources.length === 0) {
      if (cached) return cached;
      return errorResponse(
        "Live ADS-B aircraft feeds are temporarily unavailable. Please try again in a moment.",
        502,
        { feedErrors }
      );
    }

    const aircraft = Array.from(merged.values()).sort((a, b) => {
      if (a.inNepal !== b.inNepal) return a.inNepal ? -1 : 1;
      if (a.onGround !== b.onGround) return a.onGround ? 1 : -1;
      return (b.altFt ?? 0) - (a.altFt ?? 0);
    });

    const nepalCount = aircraft.reduce((acc, ac) => acc + (ac.inNepal ? 1 : 0), 0);
    const airborneCount = aircraft.reduce((acc, ac) => acc + (!ac.onGround ? 1 : 0), 0);

    const response = jsonResponse(
      {
        updatedAt: new Date().toISOString(),
        bounds: BOUNDS,
        sources: activeSources,
        feedErrors: Object.keys(feedErrors).length ? feedErrors : undefined,
        totalCount: aircraft.length,
        nepalCount,
        surroundingCount: aircraft.length - nepalCount,
        airborneCount,
        aircraft,
      },
      200,
      {
        "Cache-Control": `public, max-age=${CACHE_TTL_SECONDS}, s-maxage=${CACHE_TTL_SECONDS}`,
      }
    );

    if (cache) {
      context.waitUntil(cache.put(cacheKey, response.clone()));
    }

    return response;
  } catch (error) {
    console.error("Failed to fetch live ADS-B traffic:", error);
    return errorResponse("Failed to fetch live aircraft traffic", 500);
  }
};
