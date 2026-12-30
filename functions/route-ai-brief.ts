interface AiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

interface RouteAiEnv {
  AI?: AiBinding;
}

interface RouteStopInput {
  name?: string;
  lat: number;
  lng: number;
}

interface RouteWeatherSample {
  label: string;
  lat: number;
  lng: number;
  windKt: number | null;
  gustKt: number | null;
  windDirDeg: number | null;
  tempC: number | null;
  cloudLowPct: number | null;
  precipMm: number | null;
  wind700Kt: number | null;
  wind700DirDeg: number | null;
  wind500Kt: number | null;
}

interface StructuredBrief {
  verdict: "HIGH RISK" | "CAUTION" | "CLEAR";
  summary: string;
  topThreats: string[];
  weatherSummary: string;
  checklist: string[];
}

function toNum(v: unknown, dec = 1): number | null {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const f = Math.pow(10, dec);
  return Math.round(n * f) / f;
}

async function fetchRouteWeatherSamples(
  stops: RouteStopInput[],
  routePoints: { lat: number; lng: number }[]
): Promise<RouteWeatherSample[]> {
  const samples: { label: string; lat: number; lng: number }[] = [];
  if (stops.length >= 1) {
    samples.push({ label: stops[0].name || "Departure", lat: Number(stops[0].lat), lng: Number(stops[0].lng) });
  }
  if (routePoints.length >= 3) {
    const mid = routePoints[Math.floor(routePoints.length / 2)];
    samples.push({ label: "Midpoint", lat: Number(mid.lat), lng: Number(mid.lng) });
  } else if (stops.length >= 2) {
    samples.push({
      label: "Midpoint",
      lat: (Number(stops[0].lat) + Number(stops[stops.length - 1].lat)) / 2,
      lng: (Number(stops[0].lng) + Number(stops[stops.length - 1].lng)) / 2,
    });
  }
  if (stops.length >= 2) {
    const last = stops[stops.length - 1];
    samples.push({ label: last.name || "Destination", lat: Number(last.lat), lng: Number(last.lng) });
  }

  const valid = samples.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng));
  if (valid.length === 0) return [];

  try {
    const qs = new URLSearchParams({
      latitude: valid.map((s) => s.lat.toFixed(3)).join(","),
      longitude: valid.map((s) => s.lng.toFixed(3)).join(","),
      current: "temperature_2m,precipitation,cloud_cover_low,wind_speed_10m,wind_direction_10m,wind_gusts_10m",
      hourly: "wind_speed_700hPa,wind_direction_700hPa,wind_speed_500hPa",
      forecast_hours: "2",
      wind_speed_unit: "kn",
      timezone: "UTC",
    });
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${qs.toString()}`);
    if (!res.ok) return [];
    const raw = await res.json();
    const list = Array.isArray(raw) ? raw : [raw];
    return valid.map((s, i) => {
      const rec = list[i] as { current?: Record<string, unknown>; hourly?: Record<string, unknown[]> } | undefined;
      const c = rec?.current || {};
      const h = rec?.hourly || {};
      return {
        label: s.label,
        lat: Math.round(s.lat * 1000) / 1000,
        lng: Math.round(s.lng * 1000) / 1000,
        windKt: toNum(c.wind_speed_10m, 1),
        gustKt: toNum(c.wind_gusts_10m, 1),
        windDirDeg: toNum(c.wind_direction_10m, 0),
        tempC: toNum(c.temperature_2m, 1),
        cloudLowPct: toNum(c.cloud_cover_low, 0),
        precipMm: toNum(c.precipitation, 1),
        wind700Kt: toNum(h.wind_speed_700hPa?.[0], 1),
        wind700DirDeg: toNum(h.wind_direction_700hPa?.[0], 0),
        wind500Kt: toNum(h.wind_speed_500hPa?.[0], 1),
      };
    });
  } catch {
    return [];
  }
}

function buildRuleBasedBrief(
  payload: Record<string, any>,
  weather: RouteWeatherSample[]
): StructuredBrief {
  const sum = payload.summary || {};
  const counts = sum.counts || {};
  const hazards = Array.isArray(payload.hazards) ? payload.hazards : [];
  const htLines = Array.isArray(payload.htLines) ? payload.htLines : [];
  const cables = Array.isArray(payload.cables) ? payload.cables : [];
  const birdStrikes = Array.isArray(payload.birdStrikes) ? payload.birdStrikes : [];
  const ebird = payload.ebird || null;
  const bw = payload.brownoutWhiteout || null;

  const crossings = [
    ...htLines.filter((h: any) => h.crossesRoute),
    ...cables.filter((c: any) => c.crossesRoute),
  ];
  const highHazards = hazards.filter((h: any) => String(h.overallRisk).toLowerCase() === "high");

  const maxWind = Math.max(0, ...weather.map((w) => Number(w.gustKt ?? w.windKt ?? 0)));
  const max700 = Math.max(0, ...weather.map((w) => Number(w.wind700Kt ?? 0)));
  const maxLowCloud = Math.max(0, ...weather.map((w) => Number(w.cloudLowPct ?? 0)));
  const maxPrecip = Math.max(0, ...weather.map((w) => Number(w.precipMm ?? 0)));

  const topThreats: string[] = [];
  if (crossings.length > 0) {
    const first = crossings[0];
    topThreats.push(`${crossings.length} wire/HT crossing(s) on track (first: "${first.name}" at ~${first.alongKm} km).`);
  }
  if (highHazards.length > 0) {
    const h = highHazards[0];
    topThreats.push(`${highHazards.length} High-risk hazard log(s) in corridor (e.g. "${h.location_name}", ${h.distanceKm} km off route).`);
  }
  if (birdStrikes.length > 0) {
    const b = birdStrikes[0];
    topThreats.push(`${birdStrikes.length} logged bird strike(s) inside ±${payload.corridorKm || 5.5} km (closest: "${b.title}", ${b.distanceKm} km).`);
  }
  if (ebird && (ebird.criticalCount > 0 || ebird.totalBirds >= 40)) {
    topThreats.push(`Live eBird shows ${ebird.totalBirds} bird(s) (${ebird.criticalCount || 0} vulture, ${ebird.highCount || 0} raptor) in the corridor.`);
  }
  if (maxWind >= 20 || max700 >= 30) {
    topThreats.push(`Strong winds forecast along route (surface gusts up to ${maxWind} kt, 700hPa ridge up to ${max700} kt).`);
  }
  if (bw && Number(bw.score) >= 35) {
    const dom = bw.dominant === "whiteout" ? "Whiteout" : "Brownout";
    topThreats.push(`Destination LZ ${dom} risk: ${bw.level} (${bw.score}/100, surface: ${bw.surfaceLabel}, DA ${bw.daFt} ft)${bw.flatLight ? " + Flat-light hazard" : ""}.`);
  }
  if (topThreats.length === 0 && (hazards.length > 0 || htLines.length > 0 || cables.length > 0)) {
    topThreats.push(`${hazards.length} hazard log(s) and ${(htLines.length + cables.length)} wire/cable line(s) within ±${payload.corridorKm || 5.5} km.`);
  }
  if (topThreats.length === 0) {
    topThreats.push("No major logged hazards, wire crossings, or bird strikes inside this corridor.");
  }

  let verdict: "HIGH RISK" | "CAUTION" | "CLEAR" = "CLEAR";
  if (crossings.length > 0 || highHazards.length > 0 || birdStrikes.length > 0 || (ebird && ebird.criticalCount > 0) || maxWind >= 25 || max700 >= 35 || (bw && Number(bw.score) >= 65)) {
    verdict = "HIGH RISK";
  } else if (hazards.length > 0 || htLines.length > 0 || cables.length > 0 || (ebird && ebird.totalBirds >= 20) || maxWind >= 15 || maxLowCloud >= 60 || maxPrecip > 0 || (bw && Number(bw.score) >= 35)) {
    verdict = "CAUTION";
  }

  const fromName = payload.stops?.[0]?.name || "Departure";
  const toName = payload.stops?.[payload.stops.length - 1]?.name || "Destination";
  const summary = `${fromName} to ${toName} (${sum.totalDistanceKm || 0} km, ±${payload.corridorKm || 5.5} km corridor) is rated ${verdict} with ${counts.hazards || hazards.length} hazard log(s), ${crossings.length} wire crossing(s), and ${counts.birdStrikes || birdStrikes.length} bird strike report(s). ${sum.routeSource === "historical" ? `Route aligned to ${sum.matchedFlights || 0} prior v2track flight(s).` : "Verify valley routing as direct segment was used."}`;

  const weatherSummary =
    weather.length > 0
      ? weather
          .map((w) => `${w.label}: ${w.windKt ?? "—"}kt (gust ${w.gustKt ?? "—"}kt), ${w.tempC ?? "—"}°C, low cloud ${w.cloudLowPct ?? "—"}%, 700hPa ${w.wind700Kt ?? "—"}kt`)
          .join(" | ")
      : "Live Open-Meteo sample unavailable for this request.";

  const checklist = [
    crossings.length > 0 ? "Confirm wire/HT crossing altitudes and visual lookout before descending into valleys." : "Maintain standard wire & obstacle lookout along ridges and valley floors.",
    birdStrikes.length > 0 || (ebird && ebird.criticalCount > 0) ? "Heightened bird/vulture lookout — consider higher transit altitude through hotspots." : "Monitor thermals and valley ridges for soaring birds.",
    maxLowCloud >= 50 || maxPrecip > 0 ? "Check valley visibility & alternate LZ before committing over high passes." : "Confirm DHM/CAAN MET and local wind sock/weather reports prior to departure.",
  ];
  if (bw && Number(bw.score) >= 35) {
    const dom = bw.dominant === "whiteout" ? "whiteout" : "brownout";
    const wd = bw.conditions?.windDirDeg ?? 0;
    checklist.push(`Destination ${dom} (${bw.score}/100): brief shallow into-wind (~${wd}°) approach, pick fixed ground cue, and set go-around point.`);
  }

  return { verdict, summary, topThreats: topThreats.slice(0, 5), weatherSummary, checklist };
}

function extractJsonObject(text: string): StructuredBrief | null {
  if (!text) return null;
  const cleaned = text.replace(/```json/gi, "```").replace(/```/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const obj = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    const vRaw = String(obj.verdict || "").toUpperCase();
    const verdict: "HIGH RISK" | "CAUTION" | "CLEAR" = vRaw.includes("HIGH")
      ? "HIGH RISK"
      : vRaw.includes("CAUTION")
        ? "CAUTION"
        : "CLEAR";
    const toStrArr = (x: unknown): string[] =>
      Array.isArray(x) ? x.map((it) => String(it || "").trim()).filter(Boolean).slice(0, 5) : [];
    const summary = String(obj.summary || "").trim();
    if (!summary) return null;
    return {
      verdict,
      summary,
      topThreats: toStrArr(obj.topThreats),
      weatherSummary: String(obj.weatherSummary || "").trim(),
      checklist: toStrArr(obj.checklist),
    };
  } catch {
    return null;
  }
}

export const onRequestPost: PagesFunction<RouteAiEnv> = async (context) => {
  const { request, env } = context;

  try {
    const payload = (await request.json().catch(() => ({}))) as Record<string, any>;
    const stops: RouteStopInput[] = Array.isArray(payload.stops) ? payload.stops : [];
    const routePoints: { lat: number; lng: number }[] = Array.isArray(payload.routePoints) ? payload.routePoints : [];

    if (stops.length < 2) {
      return new Response(JSON.stringify({ error: "Analyze a route first before requesting an AI briefing." }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const weather = await fetchRouteWeatherSamples(stops, routePoints);
    const fallbackBrief = buildRuleBasedBrief(payload, weather);

    // Compact factual dossier sent to Workers AI (zero hallucination input)
    const dossier = {
      route: {
        stops: stops.map((s) => s.name),
        corridorKm: payload.corridorKm || 5.5,
        totalDistanceKm: payload.summary?.totalDistanceKm,
        estimatedMinutes: payload.summary?.estimatedMinutes,
        routeSource: payload.summary?.routeSource,
        matchedFlights: payload.summary?.matchedFlights,
        avgAltM: payload.summary?.avgAltM,
        maxAltM: payload.summary?.maxAltM,
      },
      htLinesCrossingOrNear: (Array.isArray(payload.htLines) ? payload.htLines : []).slice(0, 10).map((h: any) => ({
        name: h.name,
        crossesRoute: Boolean(h.crossesRoute),
        alongKm: h.alongKm,
        distanceKm: h.distanceKm,
      })),
      cablesCrossingOrNear: (Array.isArray(payload.cables) ? payload.cables : []).slice(0, 10).map((c: any) => ({
        name: c.name,
        group: c.group,
        crossesRoute: Boolean(c.crossesRoute),
        alongKm: c.alongKm,
        distanceKm: c.distanceKm,
      })),
      hazardLogs: (Array.isArray(payload.hazards) ? payload.hazards : []).slice(0, 10).map((h: any) => ({
        location: h.location_name,
        overallRisk: h.overallRisk,
        obstacle: h.obstacle_risk,
        burnout: h.burnout_risk,
        animal: h.animal_risk,
        alongKm: h.alongKm,
        distanceKm: h.distanceKm,
        remarks: String(h.remarks || "").slice(0, 160),
      })),
      birdStrikes: (Array.isArray(payload.birdStrikes) ? payload.birdStrikes : []).slice(0, 8).map((b: any) => ({
        title: b.title,
        birdType: b.bird_type,
        birdCount: b.bird_count,
        altitude: b.altitude,
        distanceKm: b.distanceKm,
        notes: String(b.description || "").slice(0, 120),
      })),
      liveEBird: payload.ebird
        ? {
            windowDays: payload.ebird.windowDays,
            totalBirds: payload.ebird.totalBirds,
            criticalVultures: payload.ebird.criticalCount,
            highRaptors: payload.ebird.highCount,
            largeFlocks: payload.ebird.largeFlocks,
            topAlerts: (payload.ebird.alerts || []).slice(0, 6).map((a: any) => ({
              species: a.comName,
              count: a.howMany,
              tier: a.riskTier,
              location: a.locName,
              distanceKm: a.distanceKm,
            })),
          }
        : null,
      liveWeather: weather,
      destinationBrownoutWhiteout: payload.brownoutWhiteout || null,
    };

    let brief: StructuredBrief = fallbackBrief;
    let provider: "workers-ai" | "rule-based" = "rule-based";
    let modelUsed = "Rule-based safety summary";
    let aiNote: string | null = null;

    if (env.AI && typeof env.AI.run === "function") {
      const systemPrompt =
        "You are a concise helicopter pre-flight risk briefing assistant for Nepal mountain operations. " +
        "ONLY use facts from the JSON dossier provided. NEVER invent coordinates, hazards, wires, or weather values. " +
        "Cite exact numbers (km along route, wind kt, bird counts, brownout/whiteout scores, density altitude, remarks) when relevant. " +
        "If destinationBrownoutWhiteout is present with score >= 35, include it in topThreats and add a landing-technique reminder in checklist. " +
        "Respond strictly with valid JSON matching this schema and no extra text:\n" +
        '{"verdict":"HIGH RISK|CAUTION|CLEAR","summary":"2 concise sentences","topThreats":["up to 5 concise bullets"],"weatherSummary":"1-2 sentences covering wind, gusts, low cloud, and 700hPa ridge winds","checklist":["3-4 concrete pre-flight reminders"]}';

      const models = ["@cf/meta/llama-3.1-8b-instruct", "@cf/meta/llama-3.2-3b-instruct"];
      for (const m of models) {
        try {
          const aiRes = (await env.AI.run(m, {
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: JSON.stringify(dossier) },
            ],
            max_tokens: 480,
            temperature: 0.2,
          })) as { response?: string };

          const parsed = extractJsonObject(String(aiRes?.response || ""));
          if (parsed) {
            brief = parsed;
            provider = "workers-ai";
            modelUsed = m.replace("@cf/meta/", "Workers AI · ");
            break;
          }
        } catch (err) {
          aiNote = err instanceof Error ? err.message : "Workers AI call failed";
        }
      }
    } else {
      aiNote = "Add Workers AI binding 'AI' in Cloudflare Pages Settings → Functions → Workers AI Bindings to enable Llama 3.1.";
    }

    return new Response(
      JSON.stringify({
        success: true,
        provider,
        model: modelUsed,
        aiNote: provider === "workers-ai" ? null : aiNote,
        weather,
        brief,
        advisoryNote: "Advisory only — verify official DHM/CAAN MET and local conditions. PIC retains final authority.",
      }),
      {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (err) {
    console.error("route-ai-brief error:", err);
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "Failed to generate route briefing" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
};
