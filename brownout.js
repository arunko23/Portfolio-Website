/* Landing Zone Brownout / Whiteout Analyzer for MapLocate
 * Parallel Open-Meteo + Sentinel-2 L2A (Planetary Computer) + Overpass surface detection
 * with aviation physics scoring (Density Altitude, rotor downwash class, exponential rain decay,
 * soil freeze, dew-point spread, flat-light hazard, 48h timeline & wind compass).
 */
(function () {
  'use strict';

  const PC_API = 'https://planetarycomputer.microsoft.com/api/';
  const CACHE_TTL_WX_MS = 15 * 60 * 1000;
  const CACHE_TTL_SAT_MS = 60 * 60 * 1000;
  const CACHE_TTL_SURF_MS = 2 * 60 * 60 * 1000;

  const wxCache = new Map();
  const satCache = new Map();
  const surfCache = new Map();

  const AIRCRAFT_PROFILES = {
    light: { label: 'Light Single (AS350 / H125)', downwashAdd: 0, factor: 1.0 },
    medium: { label: 'Medium Twin (Bell 412 / H145 / AW139)', downwashAdd: 9, factor: 1.08 },
    heavy: { label: 'Heavy Lift (Mi-17 / Heavy)', downwashAdd: 16, factor: 1.15 },
    fixed: { label: 'Fixed-Wing / Ambient Only', downwashAdd: -10, factor: 0.55 },
  };

  const SURFACE_OPTIONS = [
    { value: 'auto', label: 'Auto detect (map + satellite)' },
    { value: 'dirt', label: 'Loose dirt / unknown' },
    { value: 'sand', label: 'Fine sand / dust' },
    { value: 'gravel', label: 'Gravel / rocky' },
    { value: 'grass', label: 'Grass / vegetation' },
    { value: 'paved', label: 'Paved / prepared pad' },
    { value: 'snow', label: 'Snow seen on site' },
  ];

  const SURFACE_BASE_BROWNOUT = { sand: 52, dirt: 36, gravel: 18, grass: 8, paved: 3, snow: 4 };

  const QUICK_PRESETS = [
    { name: 'Lukla', lat: 27.6869, lng: 86.7297 },
    { name: 'Namche', lat: 27.8069, lng: 86.7140 },
    { name: 'EBC', lat: 28.0026, lng: 86.8528 },
    { name: 'Jomsom', lat: 28.7803, lng: 83.7228 },
    { name: 'Annapurna BC', lat: 28.5300, lng: 83.8780 },
    { name: 'Manang', lat: 28.6394, lng: 84.0883 },
    { name: 'Langtang', lat: 28.2133, lng: 85.5600 },
  ];

  const state = {
    open: false,
    minimized: false,
    pickingMap: false,
    activeSatLayer: 'off', // 'off' | 'visual' | 'ndvi' | 'ndmi' | 'ndsi'
    satLayerItemId: null,
    satLayerOffset: 0,
    marker: null,
    abortCtrl: null,
    lastResult: null,
    lastBundle: null,
    lat: 27.9881,
    lng: 86.8250,
    label: 'Everest / Khumbu',
    surface: 'auto',
    aircraft: 'light',
    hourOffset: 0,
  };

  const esc = (s) => {
    if (typeof escapeHtml === 'function') return escapeHtml(String(s ?? ''));
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  };

  const clampScore = (x) => Math.round(Math.max(0, Math.min(98, x)));
  const riskLevel = (x) => (x >= 65 ? 'High' : x >= 35 ? 'Moderate' : 'Low');
  const riskClass = (x) => (x >= 65 ? 'high' : x >= 35 ? 'med' : 'low');

  function roundKey(lat, lng) {
    return `${Number(lat).toFixed(3)},${Number(lng).toFixed(3)}`;
  }

  function getCached(cache, key, ttl) {
    const entry = cache.get(key);
    if (!entry) return undefined;
    if (Date.now() - entry.ts > ttl) {
      cache.delete(key);
      return undefined;
    }
    return entry.val;
  }

  function setCached(cache, key, val) {
    cache.set(key, { ts: Date.now(), val });
    return val;
  }

  function surfaceLabel(val) {
    return (SURFACE_OPTIONS.find((o) => o.value === val) || SURFACE_OPTIONS[1]).label;
  }

  function combineSignals(outerSignal, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error('timeout')), timeoutMs);
    const onAbort = () => ctrl.abort(outerSignal.reason);
    if (outerSignal) {
      if (outerSignal.aborted) {
        clearTimeout(timer);
        ctrl.abort(outerSignal.reason);
      } else {
        outerSignal.addEventListener('abort', onAbort, { once: true });
      }
    }
    return {
      signal: ctrl.signal,
      cleanup: () => {
        clearTimeout(timer);
        if (outerSignal) outerSignal.removeEventListener('abort', onAbort);
      },
    };
  }

  async function fetchWeather(lat, lng, outerSignal) {
    const k = roundKey(lat, lng);
    const hit = getCached(wxCache, k, CACHE_TTL_WX_MS);
    if (hit) return hit;
    const { signal, cleanup } = combineSignals(outerSignal, 12000);
    try {
      const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
        `&hourly=temperature_2m,relative_humidity_2m,dew_point_2m,precipitation,rain,snowfall,snow_depth,` +
        `soil_moisture_0_to_1cm,soil_temperature_0cm,cloud_cover,cloud_cover_low,` +
        `wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility,weather_code,surface_pressure` +
        `&wind_speed_unit=kn&past_days=3&forecast_days=3&timezone=auto`;
      const r = await fetch(url, { signal });
      if (!r.ok) throw new Error(`Weather HTTP ${r.status}`);
      const json = await r.json();
      return setCached(wxCache, k, json);
    } finally {
      cleanup();
    }
  }

  async function fetchSatellite(lat, lng, outerSignal) {
    const k = roundKey(lat, lng);
    const hit = getCached(satCache, k, CACHE_TTL_SAT_MS);
    if (hit !== undefined) return hit;
    const { signal, cleanup } = combineSignals(outerSignal, 18000);
    try {
      const since = new Date(Date.now() - 90 * 864e5).toISOString();
      const r = await fetch(PC_API + 'stac/v1/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          collections: ['sentinel-2-l2a'],
          intersects: { type: 'Point', coordinates: [lng, lat] },
          datetime: `${since}/..`,
          query: { 'eo:cloud_cover': { lt: 60 } },
          sortby: [{ field: 'datetime', direction: 'desc' }],
          limit: 8,
        }),
      });
      if (!r.ok) return setCached(satCache, k, null);
      const stac = await r.json();
      const features = Array.isArray(stac?.features) ? stac.features : [];
      for (const it of features) {
        const u = await fetch(
          `${PC_API}data/v1/item/point/${lng},${lat}?collection=sentinel-2-l2a&item=${it.id}` +
            `&assets=B03&assets=B04&assets=B08&assets=B11&assets=SCL&asset_as_band=true`,
          { signal }
        );
        if (!u.ok) continue;
        const pj = await u.json();
        const vals = Array.isArray(pj?.values) ? pj.values : [];
        const [g, rd, n, sw, scl] = vals;
        if (!g || [3, 8, 9, 10].includes(scl)) continue;
        const date = it.properties.datetime;
        const off = date > '2022-01-25' ? 1000 : 0;
        const nd = (a, b) => {
          const x = Math.max(a - off, 1);
          const y = Math.max(b - off, 1);
          return (x - y) / (x + y);
        };
        const sat = {
          id: it.id,
          date: date.slice(0, 10),
          ageDays: Math.max(0, (Date.now() - Date.parse(date)) / 864e5),
          cloudCover: Math.round(Number(it.properties?.['eo:cloud_cover'] ?? 0)),
          off,
          water: scl === 6,
          scl,
          ndvi: nd(n, rd),
          ndmi: nd(n, sw),
          ndsi: nd(g, sw),
        };
        return setCached(satCache, k, sat);
      }
      return setCached(satCache, k, null);
    } catch {
      return null;
    } finally {
      cleanup();
    }
  }

  async function detectSurface(lat, lng, outerSignal) {
    const k = roundKey(lat, lng);
    const hit = getCached(surfCache, k, CACHE_TTL_SURF_MS);
    if (hit !== undefined) return hit;
    const { signal, cleanup } = combineSignals(outerSignal, 9000);
    const q = `[out:json][timeout:8];is_in(${lat},${lng})->.a;way(pivot.a);out tags;(way(around:12,${lat},${lng})[aeroway];way(around:10,${lat},${lng})[highway];way(around:10,${lat},${lng})[surface];nwr(around:25,${lat},${lng})[aeroway=helipad];);out tags;`;
    try {
      const r = await fetch('https://overpass-api.de/api/interpreter?data=' + encodeURIComponent(q), { signal });
      if (!r.ok) return setCached(surfCache, k, null);
      const json = await r.json();
      const tags = (Array.isArray(json?.elements) ? json.elements : []).map((e) => e.tags || {});
      const has = (fn) => tags.some(fn);
      const sf = (re) => has((t) => re.test(t.surface || ''));
      let surf = null;
      if (sf(/asphalt|concrete|paved|paving|cement/)) surf = 'paved';
      else if (sf(/sand/)) surf = 'sand';
      else if (sf(/gravel|rock|pebble|compacted|scree|stone/)) surf = 'gravel';
      else if (sf(/dirt|earth|ground|mud|unpaved|clay/)) surf = 'dirt';
      else if (sf(/grass|turf/) || has((t) => /grass|meadow|forest|wood|farmland/.test((t.landuse || '') + (t.natural || '')))) surf = 'grass';
      else if (has((t) => /apron|runway|taxiway/.test(t.aeroway || ''))) surf = 'paved';
      else if (has((t) => /sand|beach|dune/.test(t.natural || ''))) surf = 'sand';
      else if (has((t) => /glacier|snow/.test(t.natural || ''))) surf = 'snow';
      else if (has((t) => /bare_rock|scree|shingle/.test(t.natural || ''))) surf = 'gravel';
      return setCached(surfCache, k, surf);
    } catch {
      return null;
    } finally {
      cleanup();
    }
  }

  function resolveEffectiveSurface(requestedSurf, detectedOsm, sat) {
    if (requestedSurf && requestedSurf !== 'auto') {
      return { surface: requestedSurf, source: 'manual', note: 'Selected manually by pilot.' };
    }
    if (detectedOsm) {
      return { surface: detectedOsm, source: 'osm', note: 'Detected from OpenStreetMap surface tags. Confirm visually on site.' };
    }
    if (sat && sat.ageDays <= 25 && !sat.water) {
      if (sat.ndsi > 0.42) {
        return { surface: 'snow', source: 'satellite', note: `Inferred from Sentinel-2 NDSI (${sat.ndsi.toFixed(2)}). Confirm on site.` };
      }
      if (sat.ndvi > 0.45) {
        return { surface: 'grass', source: 'satellite', note: `Inferred vegetation cover from Sentinel-2 NDVI (${sat.ndvi.toFixed(2)}).` };
      }
      if (sat.ndvi < 0.16 && sat.ndmi < -0.02) {
        return { surface: 'dirt', source: 'satellite', note: `Bare dry ground inferred from Sentinel-2 (NDVI ${sat.ndvi.toFixed(2)}, NDMI ${sat.ndmi.toFixed(2)}).` };
      }
    }
    return { surface: 'dirt', source: 'default', note: 'Surface not tagged on map — assuming loose dirt (conservative). Override if needed.' };
  }

  function findHourIndex(wx, hourOffset) {
    const times = wx?.hourly?.time || [];
    if (times.length === 0) return 0;
    const localIsoHour = new Date(Date.now() + (wx.utc_offset_seconds || 0) * 1000).toISOString().slice(0, 13);
    let baseIdx = times.findIndex((t) => t.startsWith(localIsoHour));
    if (baseIdx < 0) baseIdx = Math.min(72, Math.floor(times.length / 2));
    return Math.max(0, Math.min(times.length - 1, baseIdx + Number(hourOffset || 0)));
  }

  function weightedRainDecay(arr, idx, maxHours = 72) {
    let eff = 0;
    const start = Math.max(0, idx - maxHours);
    for (let j = start; j <= idx; j++) {
      const val = Number(arr?.[j] || 0);
      if (val <= 0) continue;
      const age = idx - j;
      // Half-life ~18h: fresh rain suppresses dust far more than 60h-old rain
      const weight = Math.pow(0.5, age / 18);
      eff += val * weight;
    }
    return eff;
  }

  function sumWindow(arr, idx, hours) {
    let total = 0;
    for (let j = Math.max(0, idx - hours); j <= idx; j++) {
      total += Number(arr?.[j] || 0);
    }
    return total;
  }

  function computeDensityAltitudeM(elevM, tempC) {
    const e = Number.isFinite(elevM) ? elevM : 0;
    const t = Number.isFinite(tempC) ? tempC : 15;
    const isaTemp = 15 - 0.0065 * e;
    return Math.round(e + 36.6 * (t - isaTemp));
  }

  function evaluateHour(bundle, hourOffset, requestedSurf, aircraftKey) {
    const { wx, sat, detectedOsm, lat, lng, label } = bundle;
    const h = wx.hourly;
    const i = findHourIndex(wx, hourOffset);
    const val = (k) => (Array.isArray(h[k]) ? h[k][i] : null);

    const t = Number(val('temperature_2m'));
    const rh = val('relative_humidity_2m') != null ? Number(val('relative_humidity_2m')) : null;
    const dp = val('dew_point_2m') != null ? Number(val('dew_point_2m')) : null;
    const w = Number(val('wind_speed_10m') ?? 0);
    const wd = val('wind_direction_10m') != null ? Math.round(Number(val('wind_direction_10m'))) : 0;
    const g = Number(val('wind_gusts_10m') ?? w);
    const sd = val('snow_depth') != null ? Number(val('snow_depth')) : null;
    const sm = val('soil_moisture_0_to_1cm') != null ? Number(val('soil_moisture_0_to_1cm')) : null;
    const soilT = val('soil_temperature_0cm') != null ? Number(val('soil_temperature_0cm')) : null;
    const cloud = val('cloud_cover') != null ? Number(val('cloud_cover')) : null;
    const cloudLow = val('cloud_cover_low') != null ? Number(val('cloud_cover_low')) : null;
    const vis = val('visibility') != null ? Number(val('visibility')) : null;
    const wxCode = val('weather_code') != null ? Number(val('weather_code')) : null;

    const snow24 = sumWindow(h.snowfall, i, 24);
    const snow48 = sumWindow(h.snowfall, i, 48);
    const rain72 = sumWindow(h.precipitation, i, 72);
    const effRain = weightedRainDecay(h.precipitation, i, 72);
    const elev = Number(wx.elevation ?? 0);
    const daM = computeDensityAltitudeM(elev, t);
    const daFt = Math.round(daM * 3.28084);
    const dpSpread = dp != null && Number.isFinite(t) ? Math.max(0, t - dp) : null;

    const surfInfo = resolveEffectiveSurface(requestedSurf, detectedOsm, sat);
    const surf = surfInfo.surface;
    const profile = AIRCRAFT_PROFILES[aircraftKey] || AIRCRAFT_PROFILES.light;

    const freshSat = sat && sat.ageDays <= 14;
    const satSnow = Boolean(freshSat && !sat.water && sat.ndsi > 0.4);
    const hasSnow = surf === 'snow' || satSnow || (sd != null && sd > 0.02) || snow48 > 1.0 || (wxCode != null && wxCode >= 71 && wxCode <= 77);
    const flatLight = hasSnow && ((cloud != null && cloud >= 75) || (vis != null && vis < 6000));

    let W = 0;
    let B = 0;
    const wr = [];
    const br = [];
    const addW = (n, txt) => { W += n; wr.push({ delta: n, text: txt }); };
    const addB = (n, txt) => { B += n; br.push({ delta: n, text: txt }); };

    if (hasSnow) {
      if (surf === 'snow') addW(44, 'Snow confirmed / selected on site.');
      else if (satSnow) addW(38, `Sentinel-2 NDSI (${sat.ndsi.toFixed(2)}) confirms snow cover.`);
      else addW(34, `Weather model indicates snow (depth ${sd != null ? (sd * 100).toFixed(0) : '?'} cm).`);

      if (snow24 >= 8) addW(28, `Heavy snowfall last 24 h: ${snow24.toFixed(1)} cm.`);
      else if (snow48 >= 10) addW(24, `Heavy fresh snow last 48 h: ${snow48.toFixed(1)} cm.`);
      else if (snow48 >= 1.5) addW(16, `Fresh snow last 48 h: ${snow48.toFixed(1)} cm.`);

      if (t <= -5) addW(22, `Very cold (${t.toFixed(1)} °C): dry powdery snow lifts explosively.`);
      else if (t <= -1) addW(14, `Below freezing (${t.toFixed(1)} °C): loose dry snow likely.`);
      else if (t <= 1.5) addW(6, `Near freezing (${t.toFixed(1)} °C): mixed crust/powder.`);
      else addW(-16, `Above freezing (${t.toFixed(1)} °C): wet/heavy snow suppresses lofting.`);

      if (rh != null && rh < 45 && t <= 0) addW(8, `Low humidity (${rh}%) keeps surface snow dry and powdery.`);
      if (flatLight) addW(12, `Flat-light hazard: overcast (${cloud ?? '?'}% cloud) over snow removes terrain depth cues.`);

      addB(4, 'Active snow cover suppresses dust and loose soil.');
    } else {
      wr.push({ delta: 0, text: 'No significant snow detected. Verify visually at high elevation.' });
      const base = SURFACE_BASE_BROWNOUT[surf] ?? 32;
      addB(base, `Ground surface: ${surfaceLabel(surf)} (base ${base}).`);

      const loose = surf !== 'paved';
      if (loose && sm != null) {
        if (sm < 0.10) addB(28, `Topsoil extremely dry (${(sm * 100).toFixed(0)}% VWC).`);
        else if (sm < 0.18) addB(20, `Topsoil dry (${(sm * 100).toFixed(0)}% VWC).`);
        else if (sm < 0.28) addB(8, `Topsoil mildly dry (${(sm * 100).toFixed(0)}% VWC).`);
        else addB(-12, `Topsoil moist (${(sm * 100).toFixed(0)}% VWC) — dust suppressed.`);
      }

      if (loose) {
        if (effRain < 0.5) addB(14, `No effective recent rainfall (72 h total ${rain72.toFixed(1)} mm).`);
        else if (effRain < 3) addB(5, `Minimal recent rain (weighted ${effRain.toFixed(1)} mm).`);
        else if (effRain < 8) addB(-12, `Recent rain dampens surface (weighted ${effRain.toFixed(1)} mm).`);
        else addB(-24, `Wet ground from recent rain (weighted ${effRain.toFixed(1)} mm).`);
      }

      if (loose && soilT != null && soilT <= 0) {
        addB(-10, `Frozen topsoil (${soilT.toFixed(1)} °C) partially binds loose dirt.`);
      }

      if (loose && dpSpread != null && dpSpread >= 12 && (rh == null || rh < 40)) {
        addB(9, `Very dry air (RH ${rh ?? '?'}%, spread ${dpSpread.toFixed(0)} °C) lifts fine dust quickly.`);
      }

      if (freshSat && loose) {
        if (sat.ndvi > 0.48) addB(-20, `Sentinel-2 NDVI (${sat.ndvi.toFixed(2)}) shows dense vegetation.`);
        else if (sat.ndvi > 0.30) addB(-8, `Sentinel-2 NDVI (${sat.ndvi.toFixed(2)}) shows partial vegetation.`);
        else if (sat.ndvi < 0.18 && sat.ndmi < 0.05) addB(10, `Sentinel-2 confirms bare, dry surface (NDVI ${sat.ndvi.toFixed(2)}).`);
      }
    }

    // Density Altitude / thin air rotor downwash physics
    const daFactor = daM > 4500 ? 14 : daM > 3200 ? 10 : daM > 2000 ? 5 : 0;
    if (daFactor > 0) {
      const msg = `High density altitude (${daM.toLocaleString()} m / ${daFt.toLocaleString()} ft): thinner air demands higher rotor downwash velocity.`;
      if (hasSnow) addW(daFactor, msg);
      else if (surf !== 'paved') addB(daFactor, msg);
    }

    // Wind regime: calm recirculates cloud; moderate clears downwind; strong causes blowing snow/dust
    if (w < 5) {
      const msg = `Light/calm wind (${w.toFixed(0)} kt): recirculating cloud lingers around the cockpit.`;
      if (hasSnow) addW(12, msg);
      else if (surf !== 'paved') addB(11, msg);
    } else if (w >= 6 && w <= 14) {
      const msg = `Steady breeze (${w.toFixed(0)} kt) helps clear dust/snow downwind if landing into wind.`;
      if (hasSnow) addW(-4, msg);
      else if (surf !== 'paved') addB(-4, msg);
    } else if (w >= 20 || g >= 28) {
      const msg = `Strong wind / gusts (${w.toFixed(0)}/${g.toFixed(0)} kt): ambient blowing ${hasSnow ? 'snow' : 'dust'} & turbulence.`;
      if (hasSnow) addW(14, msg);
      else if (surf !== 'paved') addB(10, msg);
    }

    // Aircraft rotor downwash profile adjustment
    if (hasSnow) {
      W = W * profile.factor + (surf !== 'paved' ? profile.downwashAdd : 0);
      if (profile.downwashAdd !== 0) wr.push({ delta: profile.downwashAdd, text: `Aircraft profile: ${profile.label}.` });
    } else if (surf !== 'paved') {
      B = B * profile.factor + profile.downwashAdd;
      if (profile.downwashAdd !== 0) br.push({ delta: profile.downwashAdd, text: `Aircraft profile: ${profile.label}.` });
    }

    const whiteout = clampScore(W);
    const brownout = clampScore(B);
    const dominant = whiteout >= brownout ? 'whiteout' : 'brownout';
    const score = Math.max(whiteout, brownout);
    const level = riskLevel(score);
    const cls = riskClass(score);

    // Confidence calculation
    let confPoints = 1; // weather loaded
    if (sat && sat.ageDays <= 14) confPoints += 2;
    else if (sat) confPoints += 1;
    if (surfInfo.source === 'manual' || surfInfo.source === 'osm') confPoints += 1;
    const confidence = confPoints >= 4 ? 'High' : confPoints >= 2 ? 'Moderate' : 'Limited';

    // Dynamic hazards & alerts
    const alerts = [];
    if (flatLight) alerts.push({ type: 'warn', text: 'Flat-light / horizon loss risk (overcast over snow).' });
    if (vis != null && vis < 5000) alerts.push({ type: 'high', text: `Low model visibility (${(vis / 1000).toFixed(1)} km) — separate IMC hazard.` });
    if (g >= 25) alerts.push({ type: 'high', text: `Strong gusts (${g.toFixed(0)} kt) — check wind limits & lee turbulence.` });
    if (daM >= 3500) alerts.push({ type: 'warn', text: `High DA ${daM.toLocaleString()} m (${daFt.toLocaleString()} ft) — confirm OGE/IGE hover power.` });
    if (hasSnow && w >= 18) alerts.push({ type: 'warn', text: `Blowing snow likely with ${w.toFixed(0)} kt winds.` });

    // Dynamic landing playbook
    const playbook = [];
    if (dominant === 'whiteout' && score >= 35) {
      playbook.push('Avoid zero-speed hover out of reference — use a shallow constant-angle approach into wind.');
      playbook.push(`Align approach toward ${wd}° (into wind) so rotor wash clears snow behind the tail.`);
      playbook.push('Identify a dark high-contrast fixed marker (rock, pole, crew) visible beside the chin bubble.');
      if (flatLight) playbook.push('Flat-light active: consider delaying or aborting if horizon/slope texture disappears.');
      playbook.push('Brief hard go-around trigger: lose visual reference → immediately apply power & climb on heading.');
    } else if (dominant === 'brownout' && score >= 35) {
      playbook.push(`Land into wind (~${wd}°) to push the dust ring downwind & maintain nose-forward ground speed.`);
      playbook.push('Use a brisk, continuous final approach to touchdown — do NOT arrest speed early in the dust cloud.');
      playbook.push('Lock eyes on a fixed ground cue 10–15 m off the nose/side; ignore illusory cloud drift cues.');
      if (aircraftKey === 'medium' || aircraftKey === 'heavy') {
        playbook.push('Higher disc loading accelerates dust bloom — perform high recon & confirm abort escape path.');
      }
      playbook.push('If references vanish before skid contact, execute immediate power-up go-around.');
    } else {
      playbook.push('Complete high & low recon, confirm slope, wires, and wind sock before committing.');
      playbook.push(`Best approach heading ~${wd}° (into wind) for optimal power margin and tail-rotor clearance.`);
      playbook.push('Maintain visual cues on a fixed reference and brief your escape/go-around heading.');
    }

    const timeIso = h.time[i] || '';
    const timeLabel = timeIso.replace('T', ' ').slice(0, 16);

    return {
      lat,
      lng,
      label: label || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      hourOffset,
      timeIso,
      timeLabel,
      elevM: Math.round(elev),
      elevFt: Math.round(elev * 3.28084),
      daM,
      daFt,
      surface: surf,
      surfaceLabel: surfaceLabel(surf),
      surfaceSource: surfInfo.source,
      surfaceNote: surfInfo.note,
      aircraft: aircraftKey,
      aircraftLabel: profile.label,
      hasSnow,
      flatLight,
      whiteout,
      brownout,
      dominant,
      score,
      level,
      riskClass: cls,
      confidence,
      conditions: {
        tempC: Number.isFinite(t) ? Math.round(t * 10) / 10 : null,
        rhPct: rh != null ? Math.round(rh) : null,
        dpSpreadC: dpSpread != null ? Math.round(dpSpread * 10) / 10 : null,
        windKt: Math.round(w),
        windDirDeg: wd,
        gustKt: Math.round(g),
        snowDepthCm: sd != null ? Math.round(sd * 100) : null,
        snow48Cm: Math.round(snow48 * 10) / 10,
        rain72Mm: Math.round(rain72 * 10) / 10,
        effRainMm: Math.round(effRain * 10) / 10,
        soilMoisturePct: sm != null ? Math.round(sm * 100) : null,
        soilTempC: soilT != null ? Math.round(soilT * 10) / 10 : null,
        cloudPct: cloud != null ? Math.round(cloud) : null,
        cloudLowPct: cloudLow != null ? Math.round(cloudLow) : null,
        visibilityKm: vis != null ? Math.round(vis / 100) / 10 : null,
      },
      satellite: sat,
      reasons: { whiteout: wr, brownout: br },
      alerts,
      playbook,
    };
  }

  function computeTimeline(bundle, requestedSurf, aircraftKey) {
    const pts = [];
    for (let hr = 0; hr <= 47; hr++) {
      const r = evaluateHour(bundle, hr, requestedSurf, aircraftKey);
      pts.push({
        hr,
        timeShort: r.timeLabel.slice(11, 16) || `+${hr}h`,
        dayShort: r.timeLabel.slice(5, 10),
        whiteout: r.whiteout,
        brownout: r.brownout,
        peak: Math.max(r.whiteout, r.brownout),
        windKt: r.conditions.windKt,
      });
    }
    // Best landing window in next 24h (lowest peak risk)
    const next24 = pts.slice(0, 24);
    let best = next24[0] || pts[0];
    for (const p of next24) {
      if (p.peak < best.peak) best = p;
    }
    return { points: pts, bestHour: best ? best.hr : 0, bestPeak: best ? best.peak : 0 };
  }

  async function fetchBundle(lat, lng, label, signal) {
    const [wxRes, satRes, osmRes] = await Promise.allSettled([
      fetchWeather(lat, lng, signal),
      fetchSatellite(lat, lng, signal),
      detectSurface(lat, lng, signal),
    ]);
    if (wxRes.status !== 'fulfilled' || !wxRes.value) {
      throw new Error('Could not load weather forecast for this spot. Check connection and try again.');
    }
    return {
      lat: Number(lat),
      lng: Number(lng),
      label: label || `${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}`,
      wx: wxRes.value,
      sat: satRes.status === 'fulfilled' ? satRes.value : null,
      detectedOsm: osmRes.status === 'fulfilled' ? osmRes.value : null,
      fetchedAt: Date.now(),
    };
  }

  // Public analyzer used by Route Check + Pre-Flight Brief
  async function analyzePoint(lat, lng, opts = {}) {
    const la = Number(lat);
    const lo = Number(lng);
    if (!Number.isFinite(la) || !Number.isFinite(lo)) throw new Error('Invalid coordinates');
    const bundle = await fetchBundle(la, lo, opts.label || '', opts.signal);
    const surf = opts.surface || 'auto';
    const ac = opts.aircraft || state.aircraft || 'light';
    const hr = Number.isFinite(Number(opts.hourOffset)) ? Number(opts.hourOffset) : 0;
    const result = evaluateHour(bundle, hr, surf, ac);
    result.timeline = computeTimeline(bundle, surf, ac);
    return { bundle, result };
  }

  function buildBriefPayload(result) {
    if (!result) return null;
    return {
      label: result.label,
      lat: Math.round(result.lat * 10000) / 10000,
      lng: Math.round(result.lng * 10000) / 10000,
      timeLabel: result.timeLabel,
      elevM: result.elevM,
      daM: result.daM,
      daFt: result.daFt,
      surfaceLabel: result.surfaceLabel,
      surfaceSource: result.surfaceSource,
      aircraftLabel: result.aircraftLabel,
      dominant: result.dominant,
      score: result.score,
      level: result.level,
      whiteout: result.whiteout,
      brownout: result.brownout,
      hasSnow: result.hasSnow,
      flatLight: result.flatLight,
      confidence: result.confidence,
      conditions: result.conditions,
      satellite: result.satellite
        ? {
            date: result.satellite.date,
            ageDays: Math.round(result.satellite.ageDays),
            ndvi: Math.round(result.satellite.ndvi * 1000) / 1000,
            ndmi: Math.round(result.satellite.ndmi * 1000) / 1000,
            ndsi: Math.round(result.satellite.ndsi * 1000) / 1000,
          }
        : null,
      topWhiteoutReasons: (result.reasons?.whiteout || []).slice(0, 3).map((r) => r.text),
      topBrownoutReasons: (result.reasons?.brownout || []).slice(0, 3).map((r) => r.text),
      alerts: (result.alerts || []).map((a) => a.text),
      playbook: (result.playbook || []).slice(0, 4),
      bestWindowHour: result.timeline ? result.timeline.bestHour : null,
      bestWindowPeak: result.timeline ? result.timeline.bestPeak : null,
    };
  }

  // ── SVG Visualizations ──
  function renderGaugeSvg(title, score, colorStart, colorEnd) {
    const pct = Math.max(0, Math.min(100, score));
    const r = 40;
    const cx = 56;
    const cy = 54;
    const circum = Math.PI * r;
    const offset = circum * (1 - pct / 100);
    const id = `bwGrad_${title.toLowerCase()}_${Math.floor(Math.random() * 1e6)}`;
    const lvl = riskLevel(pct);
    return `
      <div class="bw-gauge-card ${riskClass(pct)}">
        <svg viewBox="0 0 112 66" class="bw-gauge-svg" aria-label="${esc(title)} score ${pct}">
          <defs>
            <linearGradient id="${id}" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stop-color="${colorStart}"/>
              <stop offset="100%" stop-color="${colorEnd}"/>
            </linearGradient>
          </defs>
          <path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="rgba(148,163,184,0.28)" stroke-width="10" stroke-linecap="round"/>
          <path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="url(#${id})" stroke-width="10" stroke-linecap="round" stroke-dasharray="${circum.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"/>
          <text x="${cx}" y="${cy - 10}" text-anchor="middle" class="bw-gauge-num">${pct}</text>
          <text x="${cx}" y="${cy + 6}" text-anchor="middle" class="bw-gauge-lbl">${esc(lvl.toUpperCase())}</text>
        </svg>
        <div class="bw-gauge-title">${esc(title)}</div>
      </div>
    `;
  }

  function renderCompassSvg(windDirDeg, windKt, gustKt) {
    const dir = Number(windDirDeg || 0);
    return `
      <div class="bw-compass-box">
        <svg viewBox="0 0 88 88" class="bw-compass-svg" aria-label="Wind direction ${dir} degrees">
          <circle cx="44" cy="44" r="36" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5"/>
          <circle cx="44" cy="44" r="24" fill="none" stroke="#E2E8F0" stroke-dasharray="2 3"/>
          <text x="44" y="15" text-anchor="middle" font-size="8" font-weight="700" fill="#475569">N</text>
          <text x="44" y="79" text-anchor="middle" font-size="8" font-weight="700" fill="#94A3B8">S</text>
          <text x="76" y="47" text-anchor="middle" font-size="8" font-weight="700" fill="#94A3B8">E</text>
          <text x="12" y="47" text-anchor="middle" font-size="8" font-weight="700" fill="#94A3B8">W</text>
          <g transform="rotate(${dir} 44 44)">
            <line x1="44" y1="18" x2="44" y2="62" stroke="#0284C7" stroke-width="2.5" stroke-linecap="round"/>
            <polygon points="44,14 39,24 49,24" fill="#0284C7"/>
            <circle cx="44" cy="44" r="3.5" fill="#0F172A"/>
          </g>
        </svg>
        <div class="bw-compass-meta">
          <div><strong>Wind:</strong> ${dir}° @ ${windKt} kt</div>
          <div><strong>Gusts:</strong> ${gustKt} kt</div>
          <div class="bw-approach-tip">↗ Approach inbound ~<strong>${dir}°</strong></div>
        </div>
      </div>
    `;
  }

  function renderTimelineSvg(timeline, activeHour) {
    if (!timeline || !Array.isArray(timeline.points) || timeline.points.length === 0) return '';
    const W = 320;
    const H = 86;
    const padL = 22;
    const padR = 8;
    const padT = 8;
    const padB = 18;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;
    const pts = timeline.points;
    const xOf = (idx) => padL + (idx / (pts.length - 1)) * innerW;
    const yOf = (val) => padT + innerH * (1 - Math.max(0, Math.min(100, val)) / 100);

    const wPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p.whiteout).toFixed(1)}`).join(' ');
    const bPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p.brownout).toFixed(1)}`).join(' ');
    const curX = xOf(Math.max(0, Math.min(47, activeHour)));
    const bestX = xOf(timeline.bestHour);

    return `
      <div class="bw-timeline-wrap">
        <div class="bw-timeline-hdr">
          <span>48-Hour Risk Trend (tap to jump)</span>
          <span class="bw-best-pill">Best: +${timeline.bestHour}h (${timeline.bestPeak})</span>
        </div>
        <svg viewBox="0 0 ${W} ${H}" class="bw-timeline-svg" id="bwTimelineSvg">
          <line x1="${padL}" y1="${yOf(65)}" x2="${W - padR}" y2="${yOf(65)}" stroke="#FCA5A5" stroke-width="0.8" stroke-dasharray="2 2"/>
          <line x1="${padL}" y1="${yOf(35)}" x2="${W - padR}" y2="${yOf(35)}" stroke="#FCD34D" stroke-width="0.8" stroke-dasharray="2 2"/>
          <text x="2" y="${yOf(65) + 3}" font-size="7" fill="#DC2626">65</text>
          <text x="2" y="${yOf(35) + 3}" font-size="7" fill="#B45309">35</text>
          <text x="5" y="${yOf(0) + 3}" font-size="7" fill="#94A3B8">0</text>
          <line x1="${bestX.toFixed(1)}" y1="${padT}" x2="${bestX.toFixed(1)}" y2="${H - padB}" stroke="#16A34A" stroke-width="1.5" stroke-dasharray="2 2" opacity="0.7"/>
          <path d="${wPath}" fill="none" stroke="#0284C7" stroke-width="2" stroke-linejoin="round"/>
          <path d="${bPath}" fill="none" stroke="#D97706" stroke-width="2" stroke-linejoin="round"/>
          <line x1="${curX.toFixed(1)}" y1="${padT}" x2="${curX.toFixed(1)}" y2="${H - padB}" stroke="#0F172A" stroke-width="1.8"/>
          <text x="${padL}" y="${H - 4}" font-size="7.5" fill="#64748B">Now</text>
          <text x="${xOf(12).toFixed(1)}" y="${H - 4}" text-anchor="middle" font-size="7.5" fill="#64748B">+12h</text>
          <text x="${xOf(24).toFixed(1)}" y="${H - 4}" text-anchor="middle" font-size="7.5" fill="#64748B">+24h</text>
          <text x="${xOf(36).toFixed(1)}" y="${H - 4}" text-anchor="middle" font-size="7.5" fill="#64748B">+36h</text>
          <text x="${W - padR}" y="${H - 4}" text-anchor="end" font-size="7.5" fill="#64748B">+47h</text>
        </svg>
        <div class="bw-timeline-legend">
          <span><i style="background:#0284C7;"></i>Whiteout</span>
          <span><i style="background:#D97706;"></i>Brownout</span>
          <span><i style="background:#16A34A;"></i>Best Window</span>
        </div>
      </div>
    `;
  }

  function renderCompactSummaryCard(result, opts = {}) {
    if (!result) return '';
    const domLabel = result.dominant === 'whiteout' ? '❄️ Whiteout' : '🌪 Brownout';
    const topAlert = result.alerts?.[0]?.text || '';
    const openBtn = opts.hideButton
      ? ''
      : `<button type="button" class="bw-open-detail-btn" data-bw-open-lat="${result.lat}" data-bw-open-lng="${result.lng}" data-bw-open-lbl="${esc(result.label)}">Open Full Analyzer ↗</button>`;
    return `
      <div class="bw-route-card ${result.riskClass}">
        <div class="bw-route-card-hdr">
          <span class="bw-route-card-title">🌫️ Destination LZ · ${domLabel} Risk</span>
          <span class="route-badge ${result.riskClass}">${result.level.toUpperCase()} (${result.score})</span>
        </div>
        <div class="bw-route-bars">
          <div class="bw-mini-bar">
            <span>Whiteout</span>
            <div class="bw-mini-track"><i class="snow" style="width:${result.whiteout}%"></i></div>
            <b>${result.whiteout}</b>
          </div>
          <div class="bw-mini-bar">
            <span>Brownout</span>
            <div class="bw-mini-track"><i class="dust" style="width:${result.brownout}%"></i></div>
            <b>${result.brownout}</b>
          </div>
        </div>
        <div class="bw-route-meta">
          ${esc(result.surfaceLabel)} · Elev ${result.elevM}m (DA ${result.daFt.toLocaleString()} ft) · Wind ${result.conditions.windDirDeg}°/${result.conditions.windKt}kt (G${result.conditions.gustKt})
          ${result.flatLight ? ' · <strong>Flat Light!</strong>' : ''}
        </div>
        ${topAlert ? `<div class="bw-route-alert">⚠ ${esc(topAlert)}</div>` : ''}
        ${openBtn}
      </div>
    `;
  }

  function renderBriefSectionHtml(result) {
    if (!result) return '';
    const domText = result.dominant === 'whiteout' ? '❄️ Whiteout' : '🌪 Brownout';
    const satLine = result.satellite
      ? `Sentinel-2 ${result.satellite.date} (NDVI ${result.satellite.ndvi.toFixed(2)}, NDMI ${result.satellite.ndmi.toFixed(2)}, NDSI ${result.satellite.ndsi.toFixed(2)})`
      : 'Weather & surface model (no recent cloud-free satellite image)';
    const keyReasons = (result.dominant === 'whiteout' ? result.reasons?.whiteout : result.reasons?.brownout) || [];
    const rList = keyReasons
      .slice(0, 4)
      .map((r) => `<li>${esc(r.text)}</li>`)
      .join('');
    const playList = (result.playbook || [])
      .slice(0, 3)
      .map((p) => `<li>${esc(p)}</li>`)
      .join('');

    return `
      <div class="bw-brief-block ${result.riskClass}">
        <div class="bw-brief-hdr">
          <span>🌫️ Destination Brownout / Whiteout (${esc(result.label)})</span>
          <span class="route-badge ${result.riskClass}">${domText}: ${result.level.toUpperCase()} (${result.score}/100)</span>
        </div>
        <div class="bw-brief-bars">
          <div class="bw-mini-bar">
            <span>Whiteout</span>
            <div class="bw-mini-track"><i class="snow" style="width:${result.whiteout}%"></i></div>
            <b>${result.whiteout}/100</b>
          </div>
          <div class="bw-mini-bar">
            <span>Brownout</span>
            <div class="bw-mini-track"><i class="dust" style="width:${result.brownout}%"></i></div>
            <b>${result.brownout}/100</b>
          </div>
        </div>
        <div class="bw-brief-meta">
          <strong>Surface:</strong> ${esc(result.surfaceLabel)} · <strong>Elev:</strong> ${result.elevM}m / DA ${result.daFt.toLocaleString()} ft · <strong>Wind:</strong> ${result.conditions.windDirDeg}° @ ${result.conditions.windKt}kt (G${result.conditions.gustKt}) · <strong>Conf:</strong> ${esc(result.confidence)}
        </div>
        <div class="bw-brief-meta" style="opacity:0.85;">${esc(satLine)}</div>
        ${result.flatLight ? `<div class="bw-route-alert">⚠ Flat-Light / Loss-of-Horizon warning: overcast cloud over snow cover.</div>` : ''}
        ${rList ? `<div class="bw-brief-sub">Key Drivers</div><ul class="route-ai-list">${rList}</ul>` : ''}
        ${playList ? `<div class="bw-brief-sub">Approach Mitigation</div><ul class="route-ai-list">${playList}</ul>` : ''}
      </div>
    `;
  }

  // ── MapLibre Sentinel-2 Overlay & LZ Marker ──
  const SAT_LAYER_ID = 'bw-sentinel-overlay-layer';
  const SAT_SOURCE_ID = 'bw-sentinel-overlay-source';

  function buildSatTileUrl(itemId, mode, off) {
    if (!itemId || mode === 'off') return null;
    if (mode === 'visual') {
      return `${PC_API}data/v1/item/tiles/WebMercatorQuad/{z}/{x}/{y}@1x?collection=sentinel-2-l2a&item=${itemId}&assets=visual&asset_bidx=visual%7C1%2C2%2C3&nodata=0`;
    }
    const defs = {
      ndvi: ['B08', 'B04', 'rdylgn'],
      ndmi: ['B08', 'B11', 'rdbu'],
      ndsi: ['B03', 'B11', 'blues'],
    };
    const spec = defs[mode];
    if (!spec) return null;
    const [a, b, cmap] = spec;
    const ex = encodeURIComponent(`(${a}-${b})/(${a}+${b}-${2 * off})`);
    return `${PC_API}data/v1/item/tiles/WebMercatorQuad/{z}/{x}/{y}@1x?collection=sentinel-2-l2a&item=${itemId}&expression=${ex}&asset_as_band=true&rescale=-0.5,0.8&colormap_name=${cmap}&nodata=0`;
  }

  function applySatelliteOverlay(mode) {
    state.activeSatLayer = mode || 'off';
    document.querySelectorAll('button[data-bw-sat]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-bw-sat') === state.activeSatLayer);
    });
    if (typeof map === 'undefined' || !map || !map.isStyleLoaded()) return;

    if (map.getLayer(SAT_LAYER_ID)) map.removeLayer(SAT_LAYER_ID);
    if (map.getSource(SAT_SOURCE_ID)) map.removeSource(SAT_SOURCE_ID);

    const tileUrl = buildSatTileUrl(state.satLayerItemId, state.activeSatLayer, state.satLayerOffset);
    if (!tileUrl) return;
    map.addSource(SAT_SOURCE_ID, {
      type: 'raster',
      tiles: [tileUrl],
      tileSize: 256,
      minzoom: 8,
      maxzoom: 14,
      attribution: 'Sentinel-2, Microsoft Planetary Computer',
    });
    const beforeId = map.getLayer('route-corridor-fill') ? 'route-corridor-fill' : undefined;
    map.addLayer(
      {
        id: SAT_LAYER_ID,
        type: 'raster',
        source: SAT_SOURCE_ID,
        paint: { 'raster-opacity': state.activeSatLayer === 'visual' ? 0.92 : 0.72 },
      },
      beforeId
    );
  }

  function updateLzMarker(lat, lng, result) {
    if (typeof map === 'undefined' || !map) return;
    if (state.marker) {
      state.marker.remove();
      state.marker = null;
    }
    const cls = result ? result.riskClass : 'low';
    const el = document.createElement('div');
    el.className = `bw-map-marker ${cls}`;
    el.title = result ? `LZ ${result.dominant}: ${result.score}/100 (${result.level})` : 'Landing Zone';
    el.innerHTML = result ? (result.dominant === 'whiteout' ? '❄️' : '🌫️') : '🎯';
    state.marker = new maplibregl.Marker({ element: el, anchor: 'center' })
      .setLngLat([lng, lat])
      .addTo(map);
  }

  // ── UI Rendering ──
  function renderFullResult(container, result) {
    if (!container || !result) return;
    const domIcon = result.dominant === 'whiteout' ? '❄️' : '🌪';
    const domText = result.dominant === 'whiteout' ? 'Whiteout' : 'Brownout';
    const c = result.conditions;
    const sat = result.satellite;
    const freshSat = sat && sat.ageDays <= 14;

    const indexBar = (lbl, val, desc, color) => {
      const pct = Math.max(0, Math.min(100, ((val + 0.5) / 1.3) * 100));
      return `
        <div class="bw-idx-row">
          <span class="bw-idx-name">${lbl}</span>
          <div class="bw-idx-track"><i style="width:${pct.toFixed(0)}%;background:${color};"></i></div>
          <span class="bw-idx-val">${val.toFixed(2)}</span>
          <span class="bw-idx-desc">${esc(desc)}</span>
        </div>
      `;
    };

    const reasonsHtml = (arr) =>
      arr
        .map((r) => {
          const sign = r.delta > 0 ? `+${r.delta}` : r.delta < 0 ? `${r.delta}` : '•';
          const dCls = r.delta > 0 ? 'pos' : r.delta < 0 ? 'neg' : 'neu';
          return `<li><span class="bw-delta ${dCls}">${sign}</span><span>${esc(r.text)}</span></li>`;
        })
        .join('');

    const alertsHtml = (result.alerts || [])
      .map((a) => `<div class="bw-alert-pill ${a.type}">⚠ ${esc(a.text)}</div>`)
      .join('');

    container.innerHTML = `
      <div class="bw-verdict-banner ${result.riskClass}">
        <div>
          <div class="bw-verdict-main">${domIcon} ${result.level} ${domText} Risk</div>
          <div class="bw-verdict-sub">${esc(result.label)} · ${result.timeLabel} local · Confidence: <b>${result.confidence}</b></div>
        </div>
        <button type="button" class="bw-max-btn" id="bwMaximizeBtn" title="Open full screen view">⤢ Full</button>
      </div>

      ${alertsHtml ? `<div class="bw-alerts-stack">${alertsHtml}</div>` : ''}

      <div class="bw-gauges-row">
        ${renderGaugeSvg('Whiteout', result.whiteout, '#38BDF8', '#0369A1')}
        ${renderGaugeSvg('Brownout', result.brownout, '#FBBF24', '#B45309')}
      </div>

      <div class="bw-meta-grid">
        <div class="bw-meta-cell"><span>Elevation</span><b>${result.elevM.toLocaleString()} m (${result.elevFt.toLocaleString()} ft)</b></div>
        <div class="bw-meta-cell"><span>Density Alt</span><b>${result.daM.toLocaleString()} m (${result.daFt.toLocaleString()} ft)</b></div>
        <div class="bw-meta-cell"><span>Surface</span><b>${esc(result.surfaceLabel)}</b></div>
        <div class="bw-meta-cell"><span>Temp / RH</span><b>${c.tempC ?? '—'} °C / ${c.rhPct ?? '—'}%</b></div>
        <div class="bw-meta-cell"><span>Snow 48h / Depth</span><b>${c.snow48Cm} cm / ${c.snowDepthCm ?? '—'} cm</b></div>
        <div class="bw-meta-cell"><span>Rain 72h / Soil</span><b>${c.rain72Mm} mm / ${c.soilMoisturePct ?? '—'}%</b></div>
      </div>

      ${renderCompassSvg(c.windDirDeg, c.windKt, c.gustKt)}

      ${renderTimelineSvg(result.timeline, result.hourOffset)}

      <div class="bw-sec-card">
        <div class="bw-sec-hdr">🛰 Sentinel-2 Satellite Surface ${sat ? `(${sat.date}, ${Math.round(sat.ageDays)}d old${freshSat ? '' : ' · stale'})` : '(unavailable)'}</div>
        ${
          sat
            ? `
          ${indexBar('NDVI', sat.ndvi, sat.ndvi < 0.2 ? 'Bare/built' : sat.ndvi < 0.45 ? 'Sparse veg' : 'Dense veg', '#16A34A')}
          ${indexBar('NDMI', sat.ndmi, sat.ndmi < 0.1 ? 'Dry surface' : 'Moist/wet', '#0284C7')}
          ${indexBar('NDSI', sat.ndsi, sat.water ? 'Water' : sat.ndsi > 0.4 ? 'Snow cover' : sat.ndsi > 0 ? 'Patchy snow' : 'No snow', '#6366F1')}
          <div class="bw-sat-toggles">
            <span>Map layer:</span>
            <button type="button" class="bw-sat-btn ${state.activeSatLayer === 'off' ? 'active' : ''}" data-bw-sat="off">Off</button>
            <button type="button" class="bw-sat-btn ${state.activeSatLayer === 'visual' ? 'active' : ''}" data-bw-sat="visual">Photo</button>
            <button type="button" class="bw-sat-btn ${state.activeSatLayer === 'ndvi' ? 'active' : ''}" data-bw-sat="ndvi">NDVI</button>
            <button type="button" class="bw-sat-btn ${state.activeSatLayer === 'ndmi' ? 'active' : ''}" data-bw-sat="ndmi">NDMI</button>
            <button type="button" class="bw-sat-btn ${state.activeSatLayer === 'ndsi' ? 'active' : ''}" data-bw-sat="ndsi">NDSI</button>
          </div>
        `
            : `<p class="bw-note">No cloud-free Sentinel-2 image found within 90 days. Using weather + surface model.</p>`
        }
      </div>

      <div class="bw-sec-card">
        <div class="bw-sec-hdr">📋 Recommended Approach Playbook</div>
        <ul class="bw-playbook">${(result.playbook || []).map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
      </div>

      <details class="bw-sec-card">
        <summary class="bw-sec-hdr" style="cursor:pointer;">🔍 Score Breakdown (Why ${result.whiteout} / ${result.brownout})</summary>
        <div class="bw-reasons-cols">
          <div class="bw-reasons-title snow">Whiteout (${result.whiteout})</div>
          <ul class="bw-reasons-list">${reasonsHtml(result.reasons.whiteout)}</ul>
          <div class="bw-reasons-title dust">Brownout (${result.brownout})</div>
          <ul class="bw-reasons-list">${reasonsHtml(result.reasons.brownout)}</ul>
        </div>
        <p class="bw-note">${esc(result.surfaceNote)} Planning aid only — follow AFM &amp; company SOPs.</p>
      </details>
    `;

    container.querySelectorAll('button[data-bw-sat]').forEach((btn) => {
      btn.addEventListener('click', () => applySatelliteOverlay(btn.getAttribute('data-bw-sat') || 'off'));
    });

    const timelineSvg = container.querySelector('#bwTimelineSvg');
    if (timelineSvg) {
      timelineSvg.addEventListener('click', (e) => {
        const rect = timelineSvg.getBoundingClientRect();
        const relX = (e.clientX - rect.left) / rect.width;
        const hr = Math.max(0, Math.min(47, Math.round(((relX * 320) - 22) / (320 - 30) * 47)));
        setHourOffset(hr);
      });
    }

    const maxBtn = container.querySelector('#bwMaximizeBtn');
    if (maxBtn) {
      maxBtn.addEventListener('click', () => openFullModal());
    }
  }

  function openFullModal() {
    const ov = document.getElementById('bwModalOverlay');
    const body = document.getElementById('bwModalBody');
    const title = document.getElementById('bwModalTitle');
    if (!ov || !body || !state.lastResult) return;
    if (title) title.textContent = `🌫️ Brownout / Whiteout LZ Report · ${state.lastResult.label}`;
    renderFullResult(body, state.lastResult);
    const innerMax = body.querySelector('#bwMaximizeBtn');
    if (innerMax) innerMax.style.display = 'none';
    ov.classList.add('open');
  }

  function setHourOffset(hr) {
    const n = Math.max(0, Math.min(47, Math.round(Number(hr) || 0)));
    state.hourOffset = n;
    const slider = document.getElementById('bwHourRange');
    const lbl = document.getElementById('bwHourVal');
    if (slider) slider.value = String(n);
    if (lbl) lbl.textContent = n === 0 ? 'Now' : `+${n}h`;
    if (state.lastBundle) {
      recomputeFromBundle();
    }
  }

  function recomputeFromBundle() {
    if (!state.lastBundle) return;
    const res = evaluateHour(state.lastBundle, state.hourOffset, state.surface, state.aircraft);
    res.timeline = computeTimeline(state.lastBundle, state.surface, state.aircraft);
    state.lastResult = res;
    updateLzMarker(res.lat, res.lng, res);
    renderFullResult(document.getElementById('bwResults'), res);
    const ov = document.getElementById('bwModalOverlay');
    const modalBody = document.getElementById('bwModalBody');
    if (ov && modalBody && ov.classList.contains('open')) {
      renderFullResult(modalBody, res);
      const innerMax = modalBody.querySelector('#bwMaximizeBtn');
      if (innerMax) innerMax.style.display = 'none';
    }
    const sub = document.getElementById('bwBarSub');
    if (sub) {
      sub.textContent = `${res.label} · W:${res.whiteout} B:${res.brownout} (${res.level})`;
    }
  }

  async function runPanelAnalysis(panMap = true) {
    const latEl = document.getElementById('bwLatInput');
    const lngEl = document.getElementById('bwLngInput');
    const resEl = document.getElementById('bwResults');
    const goBtn = document.getElementById('bwAnalyzeBtn');
    const lat = Number(latEl ? latEl.value : state.lat);
    const lng = Number(lngEl ? lngEl.value : state.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      if (resEl) resEl.innerHTML = '<div class="route-status-msg err">Enter valid Latitude (-90..90) and Longitude (-180..180).</div>';
      return;
    }
    state.lat = lat;
    state.lng = lng;
    if (panMap && typeof map !== 'undefined' && map) {
      map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 11), duration: 750 });
    }
    updateLzMarker(lat, lng, null);

    if (state.abortCtrl) state.abortCtrl.abort();
    const ctrl = new AbortController();
    state.abortCtrl = ctrl;

    if (goBtn) {
      goBtn.disabled = true;
      goBtn.textContent = 'Analyzing…';
    }
    if (resEl) resEl.innerHTML = '<div class="bw-loading">Fetching weather, Sentinel-2 satellite &amp; surface data in parallel…</div>';

    try {
      const { bundle, result } = await analyzePoint(lat, lng, {
        label: state.label,
        surface: state.surface,
        aircraft: state.aircraft,
        hourOffset: state.hourOffset,
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      state.lastBundle = bundle;
      state.lastResult = result;
      state.satLayerItemId = result.satellite ? result.satellite.id : null;
      state.satLayerOffset = result.satellite ? result.satellite.off : 0;
      if (state.activeSatLayer !== 'off') applySatelliteOverlay(state.activeSatLayer);
      recomputeFromBundle();
    } catch (err) {
      if (ctrl.signal.aborted) return;
      if (resEl) resEl.innerHTML = `<div class="route-status-msg err">${esc(err.message || 'Analysis failed')}</div>`;
    } finally {
      if (state.abortCtrl === ctrl) state.abortCtrl = null;
      if (goBtn) {
        goBtn.disabled = false;
        goBtn.textContent = 'Analyze LZ';
      }
    }
  }

  function setPickMode(active) {
    state.pickingMap = Boolean(active);
    const btn = document.getElementById('bwPickMapBtn');
    if (btn) btn.classList.toggle('active', state.pickingMap);
    if (typeof map !== 'undefined' && map) {
      map.getCanvas().style.cursor = state.pickingMap ? 'crosshair' : '';
    }
    const sub = document.getElementById('bwBarSub');
    if (sub && state.pickingMap) sub.textContent = 'Tap anywhere on the map to analyze Landing Zone…';
    if (state.pickingMap && window.innerWidth <= 640) setMinimized(true);
  }

  function handleMapPick(lngLat) {
    if (!state.pickingMap || !lngLat) return false;
    setPickMode(false);
    setMinimized(false);
    state.label = `Selected (${lngLat.lat.toFixed(4)}, ${lngLat.lng.toFixed(4)})`;
    const latEl = document.getElementById('bwLatInput');
    const lngEl = document.getElementById('bwLngInput');
    if (latEl) latEl.value = lngLat.lat.toFixed(5);
    if (lngEl) lngEl.value = lngLat.lng.toFixed(5);
    runPanelAnalysis(false);
    return true;
  }

  function setMinimized(min) {
    state.minimized = Boolean(min);
    const bar = document.getElementById('bwFloatingBar');
    const btn = document.getElementById('bwBarMinBtn');
    if (bar) bar.classList.toggle('is-minimized', state.minimized);
    if (btn) {
      btn.textContent = state.minimized ? '+' : '−';
      btn.title = state.minimized ? 'Expand' : 'Minimize';
    }
  }

  function setOpen(open) {
    state.open = Boolean(open);
    const chip = document.getElementById('bwToggleBtn');
    const bar = document.getElementById('bwFloatingBar');
    if (chip) chip.classList.toggle('active', state.open);
    if (bar) bar.style.display = state.open ? 'flex' : 'none';
    if (state.open) {
      setMinimized(false);
      if (window.innerWidth <= 640 && typeof setPanelOpen === 'function') setPanelOpen(false);
    } else {
      if (state.pickingMap) setPickMode(false);
    }
  }

  function openAt(lat, lng, label) {
    const la = Number(lat);
    const lo = Number(lng);
    if (!Number.isFinite(la) || !Number.isFinite(lo)) return;
    state.lat = la;
    state.lng = lo;
    state.label = label || `${la.toFixed(4)}, ${lo.toFixed(4)}`;
    const latEl = document.getElementById('bwLatInput');
    const lngEl = document.getElementById('bwLngInput');
    if (latEl) latEl.value = la.toFixed(5);
    if (lngEl) lngEl.value = lo.toFixed(5);
    setOpen(true);
    runPanelAnalysis(true);
  }

  async function runPlaceSearch() {
    const qEl = document.getElementById('bwSearchInput');
    const hitsEl = document.getElementById('bwSearchHits');
    if (!qEl || !hitsEl) return;
    const q = qEl.value.trim();
    if (!q) {
      hitsEl.innerHTML = '';
      return;
    }
    const ql = q.toLowerCase();
    const localHits = [];
    if (typeof NEPAL_HUB_COORDS !== 'undefined' && Array.isArray(NEPAL_HUB_COORDS)) {
      for (const h of NEPAL_HUB_COORDS) {
        if (h.name.toLowerCase().includes(ql) || (h.keys || []).some((k) => k.includes(ql))) {
          localHits.push({ name: h.name, lat: h.lat, lng: h.lng });
        }
      }
    }
    const renderHits = (arr) => {
      hitsEl.innerHTML = '';
      arr.slice(0, 6).forEach((it) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'bw-hit-btn';
        b.textContent = it.name;
        b.addEventListener('click', () => {
          hitsEl.innerHTML = '';
          qEl.value = '';
          openAt(it.lat, it.lng, it.name);
        });
        hitsEl.appendChild(b);
      });
    };
    if (localHits.length > 0) renderHits(localHits);
    else hitsEl.innerHTML = '<span class="bw-note">Searching…</span>';

    try {
      const c = typeof map !== 'undefined' && map ? map.getCenter() : { lat: 27.9, lng: 86.7 };
      const r = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=5&lang=en&lat=${c.lat}&lon=${c.lng}`, { signal: AbortSignal.timeout(9000) });
      if (!r.ok) return;
      const feats = (await r.json()).features || [];
      const remoteHits = feats.map((x) => {
        const t = x.properties || {};
        const [lo, la] = x.geometry.coordinates;
        return {
          name: [...new Set([t.name, t.city || t.county, t.state, t.country].filter(Boolean))].join(', '),
          lat: la,
          lng: lo,
        };
      });
      const combined = [...localHits, ...remoteHits];
      if (combined.length === 0) hitsEl.innerHTML = '<span class="bw-note">No match found. Try coordinates or map pick.</span>';
      else renderHits(combined);
    } catch {
      if (localHits.length === 0) hitsEl.innerHTML = '<span class="bw-note">Search failed — check connection.</span>';
    }
  }

  function wireDom() {
    const chip = document.getElementById('bwToggleBtn');
    const titleWrap = document.getElementById('bwBarTitleWrap');
    const minBtn = document.getElementById('bwBarMinBtn');
    const closeBtn = document.getElementById('bwBarCloseBtn');
    const goBtn = document.getElementById('bwAnalyzeBtn');
    const pickBtn = document.getElementById('bwPickMapBtn');
    const destBtn = document.getElementById('bwUseRouteDestBtn');
    const searchBtn = document.getElementById('bwSearchBtn');
    const searchInput = document.getElementById('bwSearchInput');
    const surfSel = document.getElementById('bwSurfSelect');
    const acSel = document.getElementById('bwAircraftSelect');
    const hrRange = document.getElementById('bwHourRange');
    const presetsEl = document.getElementById('bwPresets');
    const modalOv = document.getElementById('bwModalOverlay');
    const modalClose = document.getElementById('bwModalCloseBtn');

    if (chip) chip.addEventListener('click', () => setOpen(!state.open));
    if (titleWrap) titleWrap.addEventListener('click', () => setMinimized(!state.minimized));
    if (minBtn) minBtn.addEventListener('click', () => setMinimized(!state.minimized));
    if (closeBtn) closeBtn.addEventListener('click', () => setOpen(false));
    if (goBtn) {
      goBtn.addEventListener('click', () => {
        state.label = `${Number(document.getElementById('bwLatInput')?.value || state.lat).toFixed(4)}, ${Number(document.getElementById('bwLngInput')?.value || state.lng).toFixed(4)}`;
        runPanelAnalysis(true);
      });
    }
    if (pickBtn) pickBtn.addEventListener('click', () => setPickMode(!state.pickingMap));
    if (destBtn) {
      destBtn.addEventListener('click', () => {
        const dest = window.routeLastAnalysisRef && Array.isArray(window.routeLastAnalysisRef.stops) && window.routeLastAnalysisRef.stops.length >= 2
          ? window.routeLastAnalysisRef.stops[window.routeLastAnalysisRef.stops.length - 1]
          : null;
        if (!dest) {
          const resEl = document.getElementById('bwResults');
          if (resEl) resEl.innerHTML = '<div class="route-status-msg err">Analyze a route first in Route Check to pull its destination.</div>';
          return;
        }
        openAt(dest.lat, dest.lng, dest.name || 'Route Destination');
      });
    }
    if (searchBtn) searchBtn.addEventListener('click', runPlaceSearch);
    if (searchInput) searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') runPlaceSearch(); });
    if (surfSel) {
      surfSel.addEventListener('change', () => {
        state.surface = surfSel.value;
        if (state.lastBundle) recomputeFromBundle();
      });
    }
    if (acSel) {
      acSel.addEventListener('change', () => {
        state.aircraft = acSel.value;
        if (state.lastBundle) recomputeFromBundle();
      });
    }
    if (hrRange) {
      hrRange.addEventListener('input', () => setHourOffset(hrRange.value));
    }
    if (presetsEl) {
      presetsEl.innerHTML = '';
      QUICK_PRESETS.forEach((p) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'bw-preset-chip';
        b.textContent = p.name;
        b.addEventListener('click', () => openAt(p.lat, p.lng, p.name));
        presetsEl.appendChild(b);
      });
    }
    if (modalClose && modalOv) {
      modalClose.addEventListener('click', () => modalOv.classList.remove('open'));
      modalOv.addEventListener('click', (e) => { if (e.target === modalOv) modalOv.classList.remove('open'); });
    }

    if (typeof map !== 'undefined' && map) {
      map.on('styledata', () => {
        if (state.activeSatLayer !== 'off' && state.satLayerItemId && !map.getSource(SAT_SOURCE_ID)) {
          setTimeout(() => applySatelliteOverlay(state.activeSatLayer), 80);
        }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireDom);
  } else {
    wireDom();
  }

  window.BrownoutAnalyzer = {
    analyzePoint,
    buildBriefPayload,
    renderCompactSummaryCard,
    renderBriefSectionHtml,
    openAt,
    setOpen,
    isOpen: () => state.open,
    handleMapPick,
    getLastResult: () => state.lastResult,
  };
})();
