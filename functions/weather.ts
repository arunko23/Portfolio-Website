interface WeatherEnv {
  WINDY_API_KEY?: string;
  WINDY_MAP_API_KEY?: string;
}

interface UpperWind {
  level: string;
  altFt: string;
  windKt: number | null;
  windDirDeg: number | null;
  tempC: number | null;
}

interface ForecastPoint {
  timeIso: string;
  windKt: number | null;
  gustKt: number | null;
  windDirDeg: number | null;
  tempC: number | null;
  dewpointC: number | null;
  rhPct: number | null;
  pressureHpa: number | null;
  cloudLowPct: number | null;
  cloudMidPct: number | null;
  cloudHighPct: number | null;
  precipMm: number | null;
  upperWinds: UpperWind[];
}

interface WeatherHubSummary {
  name: string;
  code: string;
  lat: number;
  lng: number;
  windKt: number | null;
  gustKt: number | null;
  windDirDeg: number | null;
  tempC: number | null;
  cloudLowPct: number | null;
  precipMm: number | null;
  timeIso: string | null;
}

const NEPAL_WEATHER_HUBS = [
  { name: "Kathmandu", code: "VNKT", lat: 27.6966, lng: 85.3591 },
  { name: "Lukla", code: "VNLK", lat: 27.6874, lng: 86.7305 },
  { name: "EBC / Gorak Shep", code: "EBC", lat: 27.9803, lng: 86.8290 },
  { name: "Pokhara", code: "VNPR", lat: 28.1870, lng: 84.0147 },
  { name: "Jomsom", code: "VNJS", lat: 28.7810, lng: 83.7238 },
  { name: "Manang", code: "VNMA", lat: 28.6410, lng: 84.0879 },
  { name: "Langtang", code: "VNLT", lat: 28.1999, lng: 85.5852 },
  { name: "Rara", code: "VNRR", lat: 29.5202, lng: 82.1467 },
  { name: "Simikot", code: "VNST", lat: 29.9712, lng: 81.8185 },
  { name: "Nepalgunj", code: "VNNG", lat: 28.1036, lng: 81.6664 },
  { name: "Biratnagar", code: "VNVT", lat: 26.4822, lng: 87.2665 },
  { name: "Tumlingtar", code: "VNTR", lat: 27.3150, lng: 87.1933 },
] as const;

interface WeatherGridPoint {
  lat: number;
  lng: number;
  windKt: number | null;
  gustKt: number | null;
  windDirDeg: number | null;
  tempC: number | null;
  cloudPct: number | null;
  precipMm: number | null;
  wind700Kt: number | null;
  wind700DirDeg: number | null;
  temp700C: number | null;
}

const WEATHER_GRID_BOUNDS = {
  south: 5.0,
  north: 52.0,
  west: 50.0,
  east: 120.0,
  cols: 11,
  rows: 7,
} as const;

const CACHE_TTL_SEC = 600; // 10 minutes
const MS_TO_KT = 1.943844;

function uvToSpeedDir(u: unknown, v: unknown): { kt: number | null; dir: number | null } {
  const un = Number(u);
  const vn = Number(v);
  if (!Number.isFinite(un) || !Number.isFinite(vn)) return { kt: null, dir: null };
  const speedMs = Math.hypot(un, vn);
  const kt = Math.round(speedMs * MS_TO_KT * 10) / 10;
  // Meteorological direction: direction wind blows FROM
  const dir = Math.round(((Math.atan2(-un, -vn) * 180) / Math.PI + 360) % 360);
  return { kt, dir };
}

function toCelsius(val: unknown, unit?: string): number | null {
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  if (unit === "K" || (!unit && n > 150)) return Math.round((n - 273.15) * 10) / 10;
  return Math.round(n * 10) / 10;
}

function toHpa(val: unknown, unit?: string): number | null {
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  if (unit === "Pa" || n > 2000) return Math.round((n / 100) * 10) / 10;
  return Math.round(n * 10) / 10;
}

function toPct(val: unknown): number | null {
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function toKt(val: unknown): number | null {
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * MS_TO_KT * 10) / 10;
}

function toNum(val: unknown, decimals = 1): number | null {
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  const f = Math.pow(10, decimals);
  return Math.round(n * f) / f;
}

async function fetchWindyPoint(
  lat: number,
  lon: number,
  apiKey: string
): Promise<{ ok: boolean; status: string; timeline: ForecastPoint[]; model: string; error?: string }> {
  const tryRequest = async (parameters: string[], levels: string[]) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      return await fetch("https://api.windy.com/api/point-forecast/v2", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lat,
          lon,
          model: "gfs",
          parameters,
          levels,
          key: apiKey,
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    let res = await tryRequest(
      ["wind", "windGust", "temp", "dewpoint", "rh", "pressure", "lclouds", "mclouds", "hclouds", "precip"],
      ["surface", "850h", "700h", "500h"]
    );

    if (res.status === 400) {
      // Retry with minimal universally supported GFS params (in case a specific param/level triggers 400)
      const firstErr = await res.text().catch(() => "");
      const retryRes = await tryRequest(
        ["wind", "windGust", "temp", "dewpoint", "pressure", "lclouds", "mclouds", "hclouds", "precip"],
        ["surface", "700h", "500h"]
      );
      if (retryRes.ok) {
        res = retryRes;
      } else {
        const retryErr = await retryRes.text().catch(() => "");
        return {
          ok: false,
          status: `http_${retryRes.status}`,
          model: "gfs",
          timeline: [],
          error: (retryErr || firstErr).slice(0, 180),
        };
      }
    }

    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      return {
        ok: false,
        status: `http_${res.status}`,
        model: "gfs",
        timeline: [],
        error: txt.slice(0, 180),
      };
    }

    const d = (await res.json()) as Record<string, unknown>;
    const units = (d.units || {}) as Record<string, string>;
    const tsArr = Array.isArray(d.ts) ? (d.ts as number[]) : [];
    if (tsArr.length === 0) {
      return { ok: false, status: "empty", model: "gfs", timeline: [] };
    }

    const arr = (key: string): unknown[] => (Array.isArray(d[key]) ? (d[key] as unknown[]) : []);

    const wuS = arr("wind_u-surface");
    const wvS = arr("wind_v-surface");
    const gustS = arr("gust-surface");
    const tempS = arr("temp-surface");
    const dewS = arr("dewpoint-surface");
    const rhS = arr("rh-surface");
    const presS = arr("pressure-surface");
    const lcld = arr("lclouds-surface");
    const mcld = arr("mclouds-surface");
    const hcld = arr("hclouds-surface");
    const precip = arr("past3hprecip-surface");

    const wu850 = arr("wind_u-850h");
    const wv850 = arr("wind_v-850h");
    const t850 = arr("temp-850h");
    const wu700 = arr("wind_u-700h");
    const wv700 = arr("wind_v-700h");
    const t700 = arr("temp-700h");
    const wu500 = arr("wind_u-500h");
    const wv500 = arr("wind_v-500h");
    const t500 = arr("temp-500h");

    // Keep entries from 3 hours ago up to 48 hours ahead (max 16 steps)
    const nowMs = Date.now();
    const timeline: ForecastPoint[] = [];
    for (let i = 0; i < tsArr.length; i++) {
      const tMs = Number(tsArr[i]);
      if (!Number.isFinite(tMs) || tMs < nowMs - 3 * 3600_000) continue;
      if (timeline.length >= 16) break;

      const sWind = uvToSpeedDir(wuS[i], wvS[i]);
      const w850 = uvToSpeedDir(wu850[i], wv850[i]);
      const w700 = uvToSpeedDir(wu700[i], wv700[i]);
      const w500 = uvToSpeedDir(wu500[i], wv500[i]);

      const upperWinds: UpperWind[] = [];
      if (w850.kt !== null || t850[i] !== undefined) {
        upperWinds.push({ level: "850 hPa", altFt: "~5,000 ft", windKt: w850.kt, windDirDeg: w850.dir, tempC: toCelsius(t850[i], units["temp-850h"]) });
      }
      upperWinds.push({ level: "700 hPa", altFt: "~10,000 ft", windKt: w700.kt, windDirDeg: w700.dir, tempC: toCelsius(t700[i], units["temp-700h"]) });
      upperWinds.push({ level: "500 hPa", altFt: "~18,000 ft", windKt: w500.kt, windDirDeg: w500.dir, tempC: toCelsius(t500[i], units["temp-500h"]) });

      timeline.push({
        timeIso: new Date(tMs).toISOString(),
        windKt: sWind.kt,
        gustKt: toKt(gustS[i]),
        windDirDeg: sWind.dir,
        tempC: toCelsius(tempS[i], units["temp-surface"]),
        dewpointC: toCelsius(dewS[i], units["dewpoint-surface"]),
        rhPct: toPct(rhS[i]),
        pressureHpa: toHpa(presS[i], units["pressure-surface"]),
        cloudLowPct: toPct(lcld[i]),
        cloudMidPct: toPct(mcld[i]),
        cloudHighPct: toPct(hcld[i]),
        precipMm: toNum(precip[i], 1),
        upperWinds,
      });
    }

    return { ok: timeline.length > 0, status: "ok", model: "GFS (Windy)", timeline };
  } catch (err) {
    return {
      ok: false,
      status: "error",
      model: "gfs",
      timeline: [],
      error: err instanceof Error ? err.message : "Network error",
    };
  }
}

async function fetchOpenMeteoPoint(lat: number, lon: number): Promise<ForecastPoint[]> {
  const qs = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    hourly: [
      "temperature_2m",
      "relative_humidity_2m",
      "dew_point_2m",
      "precipitation",
      "pressure_msl",
      "cloud_cover_low",
      "cloud_cover_mid",
      "cloud_cover_high",
      "wind_speed_10m",
      "wind_direction_10m",
      "wind_gusts_10m",
      "wind_speed_850hPa",
      "wind_direction_850hPa",
      "temperature_850hPa",
      "wind_speed_700hPa",
      "wind_direction_700hPa",
      "temperature_700hPa",
      "wind_speed_500hPa",
      "wind_direction_500hPa",
      "temperature_500hPa",
    ].join(","),
    wind_speed_unit: "kn",
    forecast_days: "3",
    timezone: "UTC",
  });

  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${qs.toString()}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { hourly?: Record<string, unknown[]> };
  const h = data.hourly;
  if (!h || !Array.isArray(h.time)) return [];

  const nowMs = Date.now();
  const timeline: ForecastPoint[] = [];
  for (let i = 0; i < h.time.length; i++) {
    const tStr = String(h.time[i]) + (String(h.time[i]).endsWith("Z") ? "" : "Z");
    const tMs = Date.parse(tStr);
    if (!Number.isFinite(tMs) || tMs < nowMs - 3600_000) continue;
    // Sample every 3 hours to match Windy's clean 3h briefing rhythm
    if (timeline.length > 0 && timeline.length * 3 > 48) break;
    if (i % 3 !== 0 && timeline.length > 0) continue;

    timeline.push({
      timeIso: new Date(tMs).toISOString(),
      windKt: toNum(h.wind_speed_10m?.[i], 1),
      gustKt: toNum(h.wind_gusts_10m?.[i], 1),
      windDirDeg: toNum(h.wind_direction_10m?.[i], 0),
      tempC: toNum(h.temperature_2m?.[i], 1),
      dewpointC: toNum(h.dew_point_2m?.[i], 1),
      rhPct: toPct(h.relative_humidity_2m?.[i]),
      pressureHpa: toNum(h.pressure_msl?.[i], 1),
      cloudLowPct: toPct(h.cloud_cover_low?.[i]),
      cloudMidPct: toPct(h.cloud_cover_mid?.[i]),
      cloudHighPct: toPct(h.cloud_cover_high?.[i]),
      precipMm: toNum(h.precipitation?.[i], 1),
      upperWinds: [
        {
          level: "850 hPa",
          altFt: "~5,000 ft",
          windKt: toNum(h.wind_speed_850hPa?.[i], 1),
          windDirDeg: toNum(h.wind_direction_850hPa?.[i], 0),
          tempC: toNum(h.temperature_850hPa?.[i], 1),
        },
        {
          level: "700 hPa",
          altFt: "~10,000 ft",
          windKt: toNum(h.wind_speed_700hPa?.[i], 1),
          windDirDeg: toNum(h.wind_direction_700hPa?.[i], 0),
          tempC: toNum(h.temperature_700hPa?.[i], 1),
        },
        {
          level: "500 hPa",
          altFt: "~18,000 ft",
          windKt: toNum(h.wind_speed_500hPa?.[i], 1),
          windDirDeg: toNum(h.wind_direction_500hPa?.[i], 0),
          tempC: toNum(h.temperature_500hPa?.[i], 1),
        },
      ],
    });
    if (timeline.length >= 16) break;
  }
  return timeline;
}

async function fetchNepalHubsWeather(): Promise<WeatherHubSummary[]> {
  const lats = NEPAL_WEATHER_HUBS.map((h) => h.lat.toFixed(4)).join(",");
  const lons = NEPAL_WEATHER_HUBS.map((h) => h.lng.toFixed(4)).join(",");
  const qs = new URLSearchParams({
    latitude: lats,
    longitude: lons,
    current: "temperature_2m,precipitation,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m",
    wind_speed_unit: "kn",
    timezone: "UTC",
  });

  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${qs.toString()}`);
  if (!res.ok) return [];
  const raw = await res.json();
  const list = Array.isArray(raw) ? raw : [raw];

  return NEPAL_WEATHER_HUBS.map((hub, i) => {
    const rec = list[i] as { current?: Record<string, unknown> } | undefined;
    const c = rec?.current || {};
    const timeRaw = c.time ? String(c.time) : null;
    return {
      name: hub.name,
      code: hub.code,
      lat: hub.lat,
      lng: hub.lng,
      windKt: toNum(c.wind_speed_10m, 1),
      gustKt: toNum(c.wind_gusts_10m, 1),
      windDirDeg: toNum(c.wind_direction_10m, 0),
      tempC: toNum(c.temperature_2m, 1),
      cloudLowPct: toPct(c.cloud_cover),
      precipMm: toNum(c.precipitation, 1),
      timeIso: timeRaw ? (timeRaw.endsWith("Z") ? timeRaw : `${timeRaw}Z`) : null,
    };
  });
}

async function fetchNepalWeatherGrid(): Promise<WeatherGridPoint[]> {
  const { south, north, west, east, cols, rows } = WEATHER_GRID_BOUNDS;
  const coords: { lat: number; lng: number }[] = [];
  for (let r = 0; r < rows; r++) {
    const lat = south + ((north - south) * r) / (rows - 1);
    for (let c = 0; c < cols; c++) {
      const lng = west + ((east - west) * c) / (cols - 1);
      coords.push({ lat: Math.round(lat * 1000) / 1000, lng: Math.round(lng * 1000) / 1000 });
    }
  }

  const qs = new URLSearchParams({
    latitude: coords.map((p) => p.lat.toFixed(1)).join(","),
    longitude: coords.map((p) => p.lng.toFixed(1)).join(","),
    current: "temperature_2m,precipitation,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m",
    hourly: "wind_speed_700hPa,wind_direction_700hPa,temperature_700hPa",
    forecast_hours: "2",
    wind_speed_unit: "kn",
    timezone: "UTC",
  });

  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${qs.toString()}`);
  if (!res.ok) return [];
  const raw = await res.json();
  const list = Array.isArray(raw) ? raw : [raw];

  return coords.map((pt, i) => {
    const rec = list[i] as { current?: Record<string, unknown>; hourly?: Record<string, unknown[]> } | undefined;
    const c = rec?.current || {};
    const h = rec?.hourly || {};
    return {
      lat: pt.lat,
      lng: pt.lng,
      windKt: toNum(c.wind_speed_10m, 1),
      gustKt: toNum(c.wind_gusts_10m, 1),
      windDirDeg: toNum(c.wind_direction_10m, 0),
      tempC: toNum(c.temperature_2m, 1),
      cloudPct: toPct(c.cloud_cover),
      precipMm: toNum(c.precipitation, 1),
      wind700Kt: toNum(h.wind_speed_700hPa?.[0], 1),
      wind700DirDeg: toNum(h.wind_direction_700hPa?.[0], 0),
      temp700C: toNum(h.temperature_700hPa?.[0], 1),
    };
  });
}

export const onRequestGet: PagesFunction<WeatherEnv> = async (context) => {
  const { request, env } = context;
  const url = new URL(request.url);
  const windyKey = env.WINDY_API_KEY?.trim() || "";
  const windyMapKey = env.WINDY_MAP_API_KEY?.trim() || "";

  // Serve browser-scoped Map Forecast API key (never cache in public CDN if absent; lock domain in Windy dashboard)
  if (url.searchParams.get("mapKey") === "1") {
    return new Response(
      JSON.stringify({
        configured: Boolean(windyMapKey),
        key: windyMapKey || null,
      }),
      {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
      }
    );
  }

  // Check Cloudflare Edge Cache
  const cache = caches.default;
  const cacheKeyUrl = new URL(request.url);
  cacheKeyUrl.searchParams.delete("refresh");
  const cacheKey = new Request(cacheKeyUrl.toString(), { method: "GET" });
  const forceRefresh = url.searchParams.get("refresh") === "1";

  if (!forceRefresh) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  }

  try {
    // 9x5 smooth weather heatmap grid across Nepal
    if (url.searchParams.get("grid") === "1") {
      const points = await fetchNepalWeatherGrid();
      const resp = new Response(
        JSON.stringify({
          mode: "grid",
          bounds: WEATHER_GRID_BOUNDS,
          provider: "open-meteo",
          updatedAt: new Date().toISOString(),
          points,
        }),
        {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": `public, max-age=${CACHE_TTL_SEC}`,
          },
        }
      );
      context.waitUntil(cache.put(cacheKey, resp.clone()));
      return resp;
    }

    // Multi-hub overview badges across Nepal
    if (url.searchParams.get("hubs") === "1") {
      const hubs = await fetchNepalHubsWeather();
      const resp = new Response(
        JSON.stringify({
          mode: "hubs",
          windyConfigured: Boolean(windyKey),
          provider: "open-meteo",
          updatedAt: new Date().toISOString(),
          hubs,
        }),
        {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": `public, max-age=${CACHE_TTL_SEC}`,
          },
        }
      );
      context.waitUntil(cache.put(cacheKey, resp.clone()));
      return resp;
    }

    // Single-point detailed aviation forecast (prefers Windy Point Forecast API v2)
    const lat = Number(url.searchParams.get("lat"));
    const lng = Number(url.searchParams.get("lng") || url.searchParams.get("lon"));
    const label = (url.searchParams.get("name") || "").trim();

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return new Response(JSON.stringify({ error: "Valid lat and lng query parameters are required." }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    let provider = "open-meteo";
    let model = "Open-Meteo GFS/ECMWF";
    let windyStatus = windyKey ? "not_tried" : "not_configured";
    let windyError = "";
    let timeline: ForecastPoint[] = [];

    if (windyKey) {
      const wRes = await fetchWindyPoint(lat, lng, windyKey);
      windyStatus = wRes.status;
      windyError = wRes.error || "";
      if (wRes.ok && wRes.timeline.length > 0) {
        provider = "windy";
        model = wRes.model;
        timeline = wRes.timeline;
      }
    }

    if (timeline.length === 0) {
      timeline = await fetchOpenMeteoPoint(lat, lng);
    }

    if (timeline.length === 0) {
      return new Response(
        JSON.stringify({ error: "Weather providers temporarily unavailable", windyStatus }),
        { status: 502, headers: { "Content-Type": "application/json" } }
      );
    }

    const resp = new Response(
      JSON.stringify({
        mode: "point",
        label: label || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        lat: Math.round(lat * 10000) / 10000,
        lng: Math.round(lng * 10000) / 10000,
        provider,
        model,
        windyConfigured: Boolean(windyKey),
        windyStatus,
        windyError: windyError || undefined,
        updatedAt: new Date().toISOString(),
        current: timeline[0],
        timeline,
      }),
      {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": `public, max-age=${CACHE_TTL_SEC}`,
        },
      }
    );
    context.waitUntil(cache.put(cacheKey, resp.clone()));
    return resp;
  } catch (err) {
    console.error("weather GET error:", err);
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "Failed to fetch weather" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
};
