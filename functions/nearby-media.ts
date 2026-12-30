import { errorResponse, jsonResponse } from "./_shared/auth";

interface NearbyMediaEnv {
  DB: D1Database;
  // Optional free API keys — stored as Cloudflare Pages secrets:
  //   wrangler pages secret put WINDY_WEBCAMS_API_KEY  (falls back to WINDY_API_KEY if set)
  //   wrangler pages secret put FLICKR_API_KEY
  WINDY_WEBCAMS_API_KEY?: string;
  WINDY_API_KEY?: string;
  FLICKR_API_KEY?: string;
}

interface LiveCameraRow {
  id: number;
  name: string;
  description: string | null;
  lat: number;
  lng: number;
  youtube_url: string;
}

interface MediaItem {
  id: string;
  source: "youtube" | "windy_webcam" | "flickr" | "wikimedia";
  title: string;
  subtitle?: string | null;
  imageUrl: string | null;
  linkUrl: string;
  lat: number;
  lng: number;
  distanceKm: number;
  timestampIso: string | null;
  ageHours: number | null;
  isLive?: boolean;
  attribution?: string;
}

const CACHE_TTL_SECONDS = 360; // 6 min — safely under Windy free-tier 10-15 min token expiry
const FETCH_TIMEOUT_MS = 5_000;

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function extractYouTubeVideoId(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "youtu.be") {
      const id = parsed.pathname.split("/").filter(Boolean)[0];
      return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
      const v = parsed.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const parts = parsed.pathname.split("/").filter(Boolean);
      for (const prefix of ["live", "embed", "shorts", "v"]) {
        const idx = parts.indexOf(prefix);
        if (idx >= 0 && parts[idx + 1] && /^[A-Za-z0-9_-]{11}$/.test(parts[idx + 1])) {
          return parts[idx + 1];
        }
      }
    }
  } catch {
    // Ignore invalid URL
  }
  return null;
}

function stripHtml(raw: string | undefined | null): string {
  if (!raw) return "";
  return raw.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}

function computeAgeHours(iso: string | null | undefined, nowMs: number): number | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(0, (nowMs - parsed) / 3_600_000);
}

async function fetchJsonWithTimeout(
  url: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "MapLocate-Nepal-LiveViews/1.0",
        ...headers,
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

async function fetchLiveCamerasFromDb(
  db: D1Database,
  lat: number,
  lng: number,
  radiusKm: number
): Promise<MediaItem[]> {
  try {
    const { results } = await db
      .prepare(
        "SELECT id, name, description, lat, lng, youtube_url FROM live_cameras WHERE is_active = 1"
      )
      .all<LiveCameraRow>();

    const out: MediaItem[] = [];
    for (const row of results || []) {
      const rLat = Number(row.lat);
      const rLng = Number(row.lng);
      if (!Number.isFinite(rLat) || !Number.isFinite(rLng)) continue;
      const dist = haversineKm(lat, lng, rLat, rLng);
      if (dist > radiusKm) continue;
      const vid = extractYouTubeVideoId(row.youtube_url);
      out.push({
        id: `yt-${row.id}`,
        source: "youtube",
        title: row.name,
        subtitle: row.description || "24/7 live stream",
        imageUrl: vid ? `https://img.youtube.com/vi/${vid}/hqdefault.jpg` : null,
        linkUrl: row.youtube_url,
        lat: rLat,
        lng: rLng,
        distanceKm: Number(dist.toFixed(1)),
        timestampIso: new Date().toISOString(),
        ageHours: 0,
        isLive: true,
        attribution: "YouTube Live",
      });
    }
    return out.sort((a, b) => a.distanceKm - b.distanceKm);
  } catch {
    return [];
  }
}

async function fetchWindyWebcams(
  apiKey: string,
  lat: number,
  lng: number,
  radiusKm: number,
  maxHours: number,
  nowMs: number
): Promise<{
  status: "ok" | "missing_key" | "unauthorized" | "error";
  error?: string;
  recent: MediaItem[];
  olderCount: number;
  older: MediaItem[];
}> {
  if (!apiKey) {
    return { status: "missing_key", recent: [], olderCount: 0, older: [] };
  }

  const clampedRadius = Math.max(1, Math.min(250, Math.round(radiusKm)));
  const url =
    `https://api.windy.com/webcams/api/v3/webcams?nearby=${lat.toFixed(4)},${lng.toFixed(4)},${clampedRadius}` +
    `&limit=12&include=images,location,urls,categories`;

  try {
    const { data } = await fetchJsonWithTimeout(url, { "x-windy-api-key": apiKey });
    const payload = data as {
      webcams?: Array<{
        webcamId?: number | string;
        title?: string;
        status?: string;
        lastUpdatedOn?: string;
        location?: {
          latitude?: number;
          longitude?: number;
          city?: string;
          region?: string;
          country?: string;
        };
        images?: {
          current?: {
            preview?: string;
            thumbnail?: string;
            icon?: string;
          };
        };
        urls?: {
          detail?: string;
        };
      }>;
    };

    const recent: MediaItem[] = [];
    const older: MediaItem[] = [];
    for (const w of payload?.webcams || []) {
      const wLat = Number(w.location?.latitude);
      const wLng = Number(w.location?.longitude);
      if (!Number.isFinite(wLat) || !Number.isFinite(wLng)) continue;
      const dist = haversineKm(lat, lng, wLat, wLng);
      const imgUrl = w.images?.current?.preview || w.images?.current?.thumbnail || null;
      const detailUrl =
        w.urls?.detail || `https://www.windy.com/webcams/${w.webcamId ?? ""}`;
      const ageHours = computeAgeHours(w.lastUpdatedOn, nowMs);
      const locParts = [w.location?.city, w.location?.region].filter(Boolean).join(", ");
      const item: MediaItem = {
        id: `windy-${w.webcamId ?? `${wLat}-${wLng}`}`,
        source: "windy_webcam",
        title: w.title || locParts || "Windy Webcam",
        subtitle: locParts || (w.status === "active" ? "Active webcam" : w.status || null),
        imageUrl: imgUrl,
        linkUrl: detailUrl,
        lat: wLat,
        lng: wLng,
        distanceKm: Number(dist.toFixed(1)),
        timestampIso: w.lastUpdatedOn || null,
        ageHours: ageHours != null ? Number(ageHours.toFixed(1)) : null,
        isLive: ageHours != null && ageHours <= 1,
        attribution: "Webcams provided by windy.com",
      };

      if (ageHours != null && ageHours <= maxHours) {
        recent.push(item);
      } else {
        older.push(item);
      }
    }

    recent.sort((a, b) => a.distanceKm - b.distanceKm);
    older.sort((a, b) => a.distanceKm - b.distanceKm);
    return { status: "ok", recent, olderCount: older.length, older };
  } catch (err) {
    const st = (err as { status?: number })?.status;
    if (st === 401 || st === 403) {
      return {
        status: "unauthorized",
        error: `Windy Webcams API returned HTTP ${st} (add a Webcams-enabled WINDY_WEBCAMS_API_KEY)`,
        recent: [],
        olderCount: 0,
        older: [],
      };
    }
    return {
      status: "error",
      error: err instanceof Error ? err.message : String(err),
      recent: [],
      olderCount: 0,
      older: [],
    };
  }
}

async function fetchFlickrRecent(
  apiKey: string,
  lat: number,
  lng: number,
  radiusKm: number,
  maxHours: number,
  nowMs: number
): Promise<{
  status: "ok" | "missing_key" | "error";
  error?: string;
  items: MediaItem[];
}> {
  if (!apiKey) {
    return { status: "missing_key", items: [] };
  }

  const clampedRadius = Math.max(1, Math.min(32, Math.round(radiusKm)));
  const minTakenSec = Math.floor((nowMs - maxHours * 3_600_000) / 1000);
  const url =
    `https://www.flickr.com/services/rest/?method=flickr.photos.search` +
    `&api_key=${encodeURIComponent(apiKey)}` +
    `&lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}&radius=${clampedRadius}&radius_units=km` +
    `&min_taken_date=${minTakenSec}&sort=date-taken-desc&safe_search=1&content_type=1` +
    `&extras=date_taken,geo,url_m,url_s,owner_name&per_page=8&format=json&nojsoncallback=1`;

  try {
    const { data } = await fetchJsonWithTimeout(url);
    const payload = data as {
      stat?: string;
      message?: string;
      photos?: {
        photo?: Array<{
          id?: string;
          owner?: string;
          ownername?: string;
          title?: string;
          datetaken?: string;
          latitude?: string | number;
          longitude?: string | number;
          url_m?: string;
          url_s?: string;
        }>;
      };
    };

    if (payload?.stat === "fail") {
      return { status: "error", error: payload.message || "Flickr API error", items: [] };
    }

    const items: MediaItem[] = [];
    for (const p of payload?.photos?.photo || []) {
      const pLat = Number(p.latitude);
      const pLng = Number(p.longitude);
      if (!Number.isFinite(pLat) || !Number.isFinite(pLng)) continue;
      const iso = p.datetaken ? new Date(p.datetaken.replace(" ", "T") + "Z").toISOString() : null;
      const ageHours = computeAgeHours(iso, nowMs);
      if (ageHours != null && ageHours > maxHours) continue;
      const imgUrl = p.url_m || p.url_s || null;
      if (!imgUrl) continue;
      items.push({
        id: `flickr-${p.id}`,
        source: "flickr",
        title: p.title?.trim() || "Flickr photo",
        subtitle: p.ownername ? `By ${p.ownername}` : null,
        imageUrl: imgUrl,
        linkUrl: `https://www.flickr.com/photos/${p.owner}/${p.id}`,
        lat: pLat,
        lng: pLng,
        distanceKm: Number(haversineKm(lat, lng, pLat, pLng).toFixed(1)),
        timestampIso: iso,
        ageHours: ageHours != null ? Number(ageHours.toFixed(1)) : null,
        attribution: "Flickr",
      });
    }
    return { status: "ok", items: items.sort((a, b) => (a.ageHours ?? 999) - (b.ageHours ?? 999)) };
  } catch (err) {
    return {
      status: "error",
      error: err instanceof Error ? err.message : String(err),
      items: [],
    };
  }
}

async function fetchWikimediaCommons(
  lat: number,
  lng: number,
  radiusKm: number,
  maxHours: number,
  nowMs: number
): Promise<{
  status: "ok" | "error";
  error?: string;
  recent: MediaItem[];
  reference: MediaItem[];
}> {
  const radiusM = Math.max(500, Math.min(10_000, Math.round(radiusKm * 1000)));
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query&generator=geosearch` +
    `&ggscoord=${lat.toFixed(4)}|${lng.toFixed(4)}&ggsradius=${radiusM}&ggsnamespace=6&ggslimit=8` +
    `&prop=coordinates|imageinfo&iiprop=url|timestamp|extmetadata&iiurlwidth=480&format=json&origin=*`;

  try {
    const { data } = await fetchJsonWithTimeout(url);
    const payload = data as {
      query?: {
        pages?: Record<
          string,
          {
            pageid?: number;
            title?: string;
            coordinates?: Array<{ lat?: number; lon?: number }>;
            imageinfo?: Array<{
              timestamp?: string;
              url?: string;
              thumburl?: string;
              descriptionurl?: string;
              extmetadata?: {
                DateTimeOriginal?: { value?: string };
                ImageDescription?: { value?: string };
                Artist?: { value?: string };
              };
            }>;
          }
        >;
      };
    };

    const recent: MediaItem[] = [];
    const reference: MediaItem[] = [];
    const pages = Object.values(payload?.query?.pages || {});

    for (const page of pages) {
      const info = page.imageinfo?.[0];
      if (!info) continue;
      const coord = page.coordinates?.[0];
      const pLat = Number(coord?.lat ?? lat);
      const pLng = Number(coord?.lon ?? lng);
      const rawDate =
        stripHtml(info.extmetadata?.DateTimeOriginal?.value) || info.timestamp || null;
      const normalizedIso = rawDate && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(rawDate)
        ? rawDate.replace(" ", "T") + "Z"
        : rawDate;
      const ageHours = computeAgeHours(normalizedIso, nowMs);
      const imgUrl = info.thumburl || info.url || null;
      if (!imgUrl) continue;

      const cleanTitle = (page.title || "Wikimedia photo")
        .replace(/^File:/i, "")
        .replace(/\.[a-z0-9]+$/i, "")
        .replace(/_/g, " ")
        .trim();

      const item: MediaItem = {
        id: `wiki-${page.pageid ?? cleanTitle}`,
        source: "wikimedia",
        title: cleanTitle,
        subtitle: stripHtml(info.extmetadata?.ImageDescription?.value).slice(0, 90) || null,
        imageUrl: imgUrl,
        linkUrl: info.descriptionurl || info.url || "https://commons.wikimedia.org/",
        lat: pLat,
        lng: pLng,
        distanceKm: Number(haversineKm(lat, lng, pLat, pLng).toFixed(1)),
        timestampIso: normalizedIso && Number.isFinite(Date.parse(normalizedIso)) ? new Date(normalizedIso).toISOString() : null,
        ageHours: ageHours != null ? Number(ageHours.toFixed(1)) : null,
        attribution: "Wikimedia Commons",
      };

      if (ageHours != null && ageHours <= maxHours) {
        recent.push(item);
      } else {
        reference.push(item);
      }
    }

    recent.sort((a, b) => a.distanceKm - b.distanceKm);
    reference.sort((a, b) => a.distanceKm - b.distanceKm);
    return { status: "ok", recent, reference };
  } catch (err) {
    return {
      status: "error",
      error: err instanceof Error ? err.message : String(err),
      recent: [],
      reference: [],
    };
  }
}

export const onRequestGet: PagesFunction<NearbyMediaEnv> = async (context) => {
  const { request, env } = context;

  try {
    const url = new URL(request.url);
    const lat = Number(url.searchParams.get("lat"));
    const lng = Number(url.searchParams.get("lng"));
    const radiusKm = Math.max(5, Math.min(200, Number(url.searchParams.get("radius")) || 35));
    const maxHours = Math.max(1, Math.min(72, Number(url.searchParams.get("maxHours")) || 7));
    const includeOlder = url.searchParams.get("includeOlder") === "1";

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return errorResponse("Valid lat and lng query parameters are required.", 400);
    }

    // Round cache key coordinates (~1 km grid) so nearby clicks share cache safely within Windy token TTL.
    const cacheUrl = new URL(request.url);
    cacheUrl.search = `?v=1&lat=${lat.toFixed(2)}&lng=${lng.toFixed(2)}&r=${Math.round(radiusKm)}&h=${Math.round(maxHours)}&o=${includeOlder ? 1 : 0}`;
    const cacheKey = new Request(cacheUrl.toString(), { method: "GET" });
    const cache = (caches as unknown as { default?: Cache }).default;

    const cached = cache ? await cache.match(cacheKey) : undefined;
    if (cached) {
      return cached;
    }

    const nowMs = Date.now();
    const windyKey = env.WINDY_WEBCAMS_API_KEY?.trim() || env.WINDY_API_KEY?.trim() || "";
    const flickrKey = env.FLICKR_API_KEY?.trim() || "";

    const [youtubeItems, windyRes, flickrRes, wikiRes] = await Promise.all([
      fetchLiveCamerasFromDb(env.DB, lat, lng, radiusKm),
      fetchWindyWebcams(windyKey, lat, lng, radiusKm, maxHours, nowMs),
      fetchFlickrRecent(flickrKey, lat, lng, radiusKm, maxHours, nowMs),
      fetchWikimediaCommons(lat, lng, radiusKm, maxHours, nowMs),
    ]);

    const recentItems: MediaItem[] = [
      ...youtubeItems,
      ...windyRes.recent,
      ...flickrRes.items,
      ...wikiRes.recent,
    ].sort((a, b) => {
      if (Boolean(a.isLive) !== Boolean(b.isLive)) return a.isLive ? -1 : 1;
      return a.distanceKm - b.distanceKm;
    });

    const referenceItems: MediaItem[] = includeOlder
      ? [...windyRes.older, ...wikiRes.reference].sort((a, b) => a.distanceKm - b.distanceKm)
      : [];

    const satelliteLinks = [
      {
        label: "Windy Live Satellite",
        note: "Near-real-time cloud/weather map",
        url: `https://www.windy.com/?satellite,${lat.toFixed(4)},${lng.toFixed(4)},8`,
      },
      {
        label: "Himawari-9 (JMA South Asia)",
        note: "Updated every 10 min",
        url: "https://www.data.jma.go.jp/mscweb/data/himawari/sat_ra.php",
      },
      {
        label: "RAMMB SLIDER Himawari-9",
        note: "10-min animated cloud loop",
        url: "https://slider.cira.colostate.edu/?satellite=himawari-9",
      },
      {
        label: "Windy Webcams Map",
        note: "All nearby public webcams",
        url: `https://www.windy.com/webcams/map?${lat.toFixed(4)},${lng.toFixed(4)},10`,
      },
    ];

    const response = jsonResponse(
      {
        updatedAt: new Date(nowMs).toISOString(),
        query: { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)), radiusKm, maxHours },
        sources: {
          youtube: { status: "ok", count: youtubeItems.length },
          windyWebcams: {
            status: windyRes.status,
            recentCount: windyRes.recent.length,
            olderCount: windyRes.olderCount,
            error: windyRes.error,
          },
          flickr: {
            status: flickrRes.status,
            count: flickrRes.items.length,
            error: flickrRes.error,
          },
          wikimedia: {
            status: wikiRes.status,
            recentCount: wikiRes.recent.length,
            referenceCount: wikiRes.reference.length,
            error: wikiRes.error,
          },
        },
        recentCount: recentItems.length,
        referenceAvailableCount: windyRes.olderCount + wikiRes.reference.length,
        recentItems,
        referenceItems,
        satelliteLinks,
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
    console.error("Failed to fetch nearby live media:", error);
    return errorResponse("Failed to load nearby live views and recent photos", 500);
  }
};
