import { errorResponse, jsonResponse } from "./_shared/auth";

interface EBirdEnv {
  EBIRD_API_TOKEN?: string;
}

interface EBirdRawObs {
  speciesCode?: string;
  comName?: string;
  sciName?: string;
  locId?: string;
  locName?: string;
  obsDt?: string;
  howMany?: number;
  lat?: number;
  lng?: number;
  obsValid?: boolean;
  obsReviewed?: boolean;
  locationPrivate?: boolean;
  subId?: string;
}

type RiskTier = "critical" | "high" | "moderate" | "low";

interface ClassifiedObs {
  id: string;
  speciesCode: string;
  comName: string;
  sciName: string;
  locName: string;
  obsDt: string;
  howMany: number;
  lat: number;
  lng: number;
  subId: string | null;
  riskTier: RiskTier;
  riskCategory: string;
  weight: number;
}

// 20 overlapping 50 km-radius circles tiling ~100% of Nepal (80.0E-88.3E, 26.2N-30.4N)
// — Far-West, Mid-West, High Himalayas, Central valleys, Terai wetlands, and Far-East.
const NEPAL_HUBS = [
  { name: "Humla-Api", lat: 29.95, lng: 81.20, dist: 50 },
  { name: "Dhangadhi-Shuklaphanta", lat: 28.80, lng: 80.50, dist: 50 },
  { name: "Dipayal-Dadeldhura", lat: 29.30, lng: 80.95, dist: 50 },
  { name: "Bardia-Nepalgunj", lat: 28.20, lng: 81.50, dist: 50 },
  { name: "Rara-Mugu", lat: 29.50, lng: 82.10, dist: 50 },
  { name: "Surkhet-Dailekh", lat: 28.60, lng: 81.70, dist: 50 },
  { name: "Upper-Dolpa", lat: 29.10, lng: 82.95, dist: 50 },
  { name: "Dang-Pyuthan", lat: 28.05, lng: 82.55, dist: 50 },
  { name: "Lumbini-Bhairahawa", lat: 27.55, lng: 83.40, dist: 50 },
  { name: "Jomsom-Mustang", lat: 28.85, lng: 83.80, dist: 50 },
  { name: "Pokhara-Annapurna", lat: 28.22, lng: 84.00, dist: 50 },
  { name: "Manang-Gorkha", lat: 28.65, lng: 84.55, dist: 50 },
  { name: "Chitwan", lat: 27.55, lng: 84.40, dist: 50 },
  { name: "Langtang-Rasuwa", lat: 28.25, lng: 85.45, dist: 50 },
  { name: "Kathmandu", lat: 27.70, lng: 85.32, dist: 50 },
  { name: "Janakpur-Parsa", lat: 26.85, lng: 85.85, dist: 50 },
  { name: "Rolwaling-Ramechhap", lat: 27.70, lng: 86.10, dist: 50 },
  { name: "Lukla-Everest", lat: 27.75, lng: 86.80, dist: 50 },
  { name: "Koshi-Biratnagar", lat: 26.65, lng: 87.05, dist: 50 },
  { name: "Taplejung-Ilam-Jhapa", lat: 27.05, lng: 87.85, dist: 50 },
] as const;

const MAX_SPECIES_DETAIL_FETCHES = 25; // 1 + 20 + 25 = 46 subrequests (under CF 50 limit)
const CACHE_TTL_SECONDS = 1800; // 30 minutes
const FETCH_TIMEOUT_MS = 10_000;

const CRITICAL_REGEX = /\b(vulture|lammergeier|griffon|condor)\b/i;
const HIGH_REGEX =
  /\b(eagle|kite|buzzard|hawk|harrier|falcon|kestrel|osprey|shikra|goshawk|sparrowhawk|baza|besra|merlin|hobby|crane|stork|adjutant|pelican)\b/i;
const MODERATE_REGEX =
  /\b(heron|egret|bittern|ibis|spoonbill|cormorant|anhinga|darter|goose|swan|shelduck|merganser|gull|tern|owl|owlet|eagle-owl|crow|raven|magpie|chough|pheasant|monal|tragopan|peafowl|hornbill|lapwing|curlew|openbill)\b/i;

function classifyBirdHazard(
  comName: string,
  sciName: string,
  howMany: number
): { riskTier: RiskTier; riskCategory: string; weight: number } {
  const text = `${comName} ${sciName}`;
  const countBoost = 1 + Math.min(Math.log1p(Math.max(1, howMany)) * 0.28, 1.1);

  if (CRITICAL_REGEX.test(text)) {
    return {
      riskTier: "critical",
      riskCategory: "Vulture / Soaring Scavenger",
      weight: Math.round(1.0 * countBoost * 100) / 100,
    };
  }
  if (HIGH_REGEX.test(text)) {
    const isRaptor = /\b(eagle|kite|buzzard|hawk|harrier|falcon|kestrel|osprey|shikra|goshawk|sparrowhawk|baza|besra|merlin|hobby)\b/i.test(
      text
    );
    return {
      riskTier: "high",
      riskCategory: isRaptor ? "Eagle / Raptor" : "Large Soaring Bird",
      weight: Math.round(0.75 * countBoost * 100) / 100,
    };
  }
  if (MODERATE_REGEX.test(text) || howMany >= 20) {
    return {
      riskTier: "moderate",
      riskCategory: howMany >= 20 ? "Large Flock" : "Medium / Valley Bird",
      weight: Math.round(0.42 * countBoost * 100) / 100,
    };
  }
  return {
    riskTier: "low",
    riskCategory: "General Sighting",
    weight: Math.round(0.14 * countBoost * 100) / 100,
  };
}

async function fetchEBirdJson(url: string, token: string): Promise<EBirdRawObs[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "X-eBirdApiToken": token,
        Accept: "application/json",
      },
    });
    if (!res.ok) {
      throw new Error(`eBird HTTP ${res.status}`);
    }
    const data = (await res.json()) as unknown;
    return Array.isArray(data) ? (data as EBirdRawObs[]) : [];
  } finally {
    clearTimeout(timer);
  }
}

function tierRank(t: RiskTier): number {
  if (t === "critical") return 3;
  if (t === "high") return 2;
  if (t === "moderate") return 1;
  return 0;
}

export const onRequestGet: PagesFunction<EBirdEnv> = async (context) => {
  const { request, env } = context;

  try {
    const token = env.EBIRD_API_TOKEN?.trim();
    if (!token) {
      return errorResponse(
        "eBird API token is not configured. Add EBIRD_API_TOKEN in Cloudflare Pages secrets.",
        503
      );
    }

    const url = new URL(request.url);
    const rawBack = Number(url.searchParams.get("back") || "14");
    const backDays = Number.isFinite(rawBack)
      ? Math.max(1, Math.min(30, Math.round(rawBack)))
      : 14;
    const forceRefresh = url.searchParams.get("refresh") === "1";

    // Edge cache key scoped to backDays (avoids burning eBird API quota)
    const cacheUrl = new URL(request.url);
    cacheUrl.search = `?back=${backDays}&v=3`;
    const cacheKey = new Request(cacheUrl.toString(), { method: "GET" });
    const cache = (caches as unknown as { default?: Cache }).default;

    if (!forceRefresh && cache) {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    }

    // Phase 1: Nationwide latest-per-species + 20 regional hubs tiling all of Nepal
    const phase1Urls = [
      `https://api.ebird.org/v2/data/obs/NP/recent?back=${backDays}&maxResults=10000`,
      ...NEPAL_HUBS.map(
        (h) =>
          `https://api.ebird.org/v2/data/obs/geo/recent?lat=${h.lat}&lng=${h.lng}&dist=${h.dist}&back=${backDays}&maxResults=10000`
      ),
    ];

    const settled = await Promise.allSettled(phase1Urls.map((u) => fetchEBirdJson(u, token)));
    const allRaw: EBirdRawObs[] = [];
    let succeededFeeds = 0;
    let firstError: string | null = null;

    for (const r of settled) {
      if (r.status === "fulfilled") {
        succeededFeeds += 1;
        allRaw.push(...r.value);
      } else if (!firstError) {
        firstError = r.reason instanceof Error ? r.reason.message : String(r.reason);
      }
    }

    if (succeededFeeds === 0) {
      return errorResponse(
        `Could not reach eBird API (${firstError || "upstream error"}).`,
        502
      );
    }

    // Phase 2: Pull EVERY recent sighting nationwide for all detected vultures & top eagles/raptors
    // (because /obs/NP/recent returns only 1 record per species across the country).
    const hazardSpeciesPriority = new Map<string, number>();
    for (const row of allRaw) {
      const code = String(row.speciesCode || "").trim();
      const comName = String(row.comName || "").trim();
      if (!code || !comName) continue;
      const sciName = String(row.sciName || "").trim();
      const { riskTier } = classifyBirdHazard(comName, sciName, Number(row.howMany) || 1);
      if (riskTier !== "critical" && riskTier !== "high") continue;
      const isRaptor = /\b(vulture|lammergeier|griffon|eagle|kite|buzzard|hawk|harrier|falcon|kestrel|osprey)\b/i.test(
        comName
      );
      const priority = riskTier === "critical" ? 3 : isRaptor ? 2 : 1;
      const prev = hazardSpeciesPriority.get(code) || 0;
      if (priority > prev) hazardSpeciesPriority.set(code, priority);
    }

    const detailCodes = Array.from(hazardSpeciesPriority.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_SPECIES_DETAIL_FETCHES)
      .map(([code]) => code);

    if (detailCodes.length > 0) {
      const phase2Settled = await Promise.allSettled(
        detailCodes.map((code) =>
          fetchEBirdJson(
            `https://api.ebird.org/v2/data/obs/NP/recent/${encodeURIComponent(code)}?back=${backDays}&maxResults=1000`,
            token
          )
        )
      );
      for (const r of phase2Settled) {
        if (r.status === "fulfilled") {
          succeededFeeds += 1;
          allRaw.push(...r.value);
        }
      }
    }

    const dedup = new Map<string, ClassifiedObs>();
    for (const row of allRaw) {
      const lat = Number(row.lat);
      const lng = Number(row.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const comName = String(row.comName || "").trim();
      if (!comName) continue;
      const sciName = String(row.sciName || "").trim();
      const speciesCode = String(row.speciesCode || comName.toLowerCase()).trim();
      const obsDt = String(row.obsDt || "").trim();
      const locKey = row.locId || `${lat.toFixed(3)},${lng.toFixed(3)}`;
      const key = `${speciesCode}|${locKey}|${obsDt}`;
      if (dedup.has(key)) continue;

      const howMany =
        Number.isFinite(Number(row.howMany)) && Number(row.howMany) > 0
          ? Math.round(Number(row.howMany))
          : 1;
      const { riskTier, riskCategory, weight } = classifyBirdHazard(comName, sciName, howMany);

      dedup.set(key, {
        id: key,
        speciesCode,
        comName,
        sciName,
        locName: String(row.locName || "Nepal").trim(),
        obsDt,
        howMany,
        lat: Math.round(lat * 100000) / 100000,
        lng: Math.round(lng * 100000) / 100000,
        subId: row.subId ? String(row.subId) : null,
        riskTier,
        riskCategory,
        weight,
      });
    }

    const observations = Array.from(dedup.values()).sort(
      (a, b) =>
        tierRank(b.riskTier) - tierRank(a.riskTier) ||
        b.howMany - a.howMany ||
        b.obsDt.localeCompare(a.obsDt)
    );

    let criticalCount = 0;
    let highCount = 0;
    let moderateCount = 0;
    let lowCount = 0;

    const topMap = new Map<
      string,
      {
        comName: string;
        speciesCode: string;
        riskTier: RiskTier;
        riskCategory: string;
        sightings: number;
        totalBirds: number;
        lat: number;
        lng: number;
      }
    >();

    for (const obs of observations) {
      if (obs.riskTier === "critical") criticalCount += 1;
      else if (obs.riskTier === "high") highCount += 1;
      else if (obs.riskTier === "moderate") moderateCount += 1;
      else lowCount += 1;

      if (obs.riskTier === "critical" || obs.riskTier === "high") {
        const existing = topMap.get(obs.speciesCode);
        if (!existing) {
          topMap.set(obs.speciesCode, {
            comName: obs.comName,
            speciesCode: obs.speciesCode,
            riskTier: obs.riskTier,
            riskCategory: obs.riskCategory,
            sightings: 1,
            totalBirds: obs.howMany,
            lat: obs.lat,
            lng: obs.lng,
          });
        } else {
          existing.sightings += 1;
          existing.totalBirds += obs.howMany;
        }
      }
    }

    const topHazardSpecies = Array.from(topMap.values())
      .sort(
        (a, b) =>
          tierRank(b.riskTier) - tierRank(a.riskTier) ||
          b.sightings - a.sightings ||
          b.totalBirds - a.totalBirds
      )
      .slice(0, 10);

    const payload = {
      success: true,
      region: "NP",
      backDays,
      fetchedAt: new Date().toISOString(),
      feedsSucceeded: succeededFeeds,
      summary: {
        total: observations.length,
        critical: criticalCount,
        high: highCount,
        moderate: moderateCount,
        low: lowCount,
        hazardTotal: criticalCount + highCount,
      },
      topHazardSpecies,
      observations,
    };

    const response = jsonResponse(payload, 200);
    const cacheable = new Response(response.body, {
      status: response.status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": `public, max-age=${CACHE_TTL_SECONDS}`,
      },
    });

    if (cache) {
      context.waitUntil(cache.put(cacheKey, cacheable.clone()));
    }
    return cacheable;
  } catch (err) {
    console.error("ebird GET error:", err);
    const msg = err instanceof Error ? err.message : "Failed to load eBird sightings";
    return errorResponse(msg, 500);
  }
};
