(function () {
  'use strict';

  // ── Constants ──────────────────────────────────────────────────────────────
  const DB_NAME = 'pilot_telemetry_compare_v1';
  const DB_STORE = 'datasets';
  const PALETTE = [
    '#1a73e8', // blue
    '#e37400', // amber-orange
    '#137333', // green
    '#c5221f', // red
    '#7b1fa2', // purple
    '#00838f', // teal
    '#ad1457', // magenta
    '#455a64', // slate
  ];

  const IMU_KEYS = ['accelX', 'accelY', 'accelZ', 'gyroX', 'gyroY', 'gyroZ', 'pitch', 'roll', 'yaw'];
  const IMU_META = {
    accelX: { label: 'Accel X', unit: 'g', digits: 2 },
    accelY: { label: 'Accel Y', unit: 'g', digits: 2 },
    accelZ: { label: 'Accel Z', unit: 'g', digits: 2 },
    gyroX:  { label: 'Gyro X',  unit: '°/s', digits: 1 },
    gyroY:  { label: 'Gyro Y',  unit: '°/s', digits: 1 },
    gyroZ:  { label: 'Gyro Z',  unit: '°/s', digits: 1 },
    pitch:  { label: 'Pitch',   unit: '°', digits: 1 },
    roll:   { label: 'Roll',    unit: '°', digits: 1 },
    yaw:    { label: 'Yaw',     unit: '°', digits: 1 },
  };

  const MONTHS = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
  };

  // ── App State ──────────────────────────────────────────────────────────────
  const state = {
    datasets: [],         // Parsed pilot CSV datasets
    allFlights: [],       // Flattened flight legs across all datasets
    sectorKey: '',        // Selected normalized sector route key, or '__ALL__'
    showAllSectors: false,
    selectedFlightIds: [],
    alignMode: 'pct',     // 'pct' | 'nm' | 'time'
    sliceMode: 'waypoint',// 'waypoint' | 'pct'
    fromWpKey: '',
    toWpKey: '',
    rangeStartPct: 0,
    rangeEndPct: 100,
    manualOverrides: {},  // { [flightId]: { startIdx, endIdx } }
    valueMode: 'adjusted',// 'adjusted' | 'raw'
    baselineStat: 'median', // 'median' | 'mean'
    baselineScope: 'all_stationary', // 'all_stationary' | 'nearest_stationary' | 'stationary_and_stopped'
    showNoiseBand: true,
    smooth: false,
    showPoints: true,
    mapLayer: 'topo',     // 'topo' | 'osm' | 'svg'
    chartTab: 'all',
    chartsExpanded: false,
    rawSearch: '',
    rawCellOnly: false,
    pendingUploads: [],
    renameTargetId: null,
    // Live V2Track API state
    apiStartDate: '',
    apiEndDate: '',
    apiAircraft: 'ALL',
    apiPilot: 'ALL',
    apiStatus: 'loading', // 'loading' | 'live' | 'auth' | 'error'
    apiHasImu: null,
    apiExtraKeys: [],
    apiRocNote: '',
    devKey: '',
  };

  const charts = {};
  let leafletMap = null;
  let tileLayer = null;
  let currentTileLayerKey = null;
  let mapOverlayGroup = null;
  let toastTimer = null;

  // ── Utilities ──────────────────────────────────────────────────────────────
  function escapeHtml(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmt(num, digits = 1) {
    if (num === null || num === undefined || !Number.isFinite(num)) return '—';
    return num.toFixed(digits);
  }

  function fmtSigned(num, digits = 1) {
    if (num === null || num === undefined || !Number.isFinite(num)) return '—';
    const rounded = Number(num.toFixed(digits));
    if (rounded === 0) return (0).toFixed(digits);
    return (rounded > 0 ? '+' : '') + rounded.toFixed(digits);
  }

  function fmtDuration(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '—';
    const s = Math.round(sec);
    const m = Math.floor(s / 60);
    const rem = s % 60;
    if (m >= 60) {
      const h = Math.floor(m / 60);
      return `${h}h ${String(m % 60).padStart(2, '0')}m`;
    }
    return `${m}:${String(rem).padStart(2, '0')}`;
  }

  function fmtTimeShort(ms, rawFallback) {
    if (!Number.isFinite(ms)) return rawFallback || '—';
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  }

  function fmtDateShort(ms) {
    if (!Number.isFinite(ms)) return '';
    const d = new Date(ms);
    const mon = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()];
    return `${String(d.getDate()).padStart(2, '0')} ${mon} ${d.getFullYear()}`;
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
  }

  function parseNumber(raw) {
    if (raw === null || raw === undefined) return null;
    const cleaned = String(raw).trim().replace(/,/g, '').replace(/\s*nm$/i, '');
    if (!cleaned || cleaned === '-' || cleaned === '—' || cleaned.toLowerCase() === 'n/a') return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }

  // Parse DMS like 27°58'51"N or decimal degrees
  function parseCoord(raw) {
    if (raw === null || raw === undefined) return null;
    const s = String(raw).trim();
    if (!s) return null;
    const dms = s.match(/^(-?\d+(?:\.\d+)?)\s*°\s*(\d+(?:\.\d+)?)\s*['′]\s*(\d+(?:\.\d+)?)\s*["″]?\s*([NSEW])?$/i);
    if (dms) {
      const deg = Number(dms[1]);
      const min = Number(dms[2]);
      const sec = Number(dms[3]);
      const dir = (dms[4] || '').toUpperCase();
      let dec = Math.abs(deg) + min / 60 + sec / 3600;
      if (dir === 'S' || dir === 'W' || (!dir && deg < 0)) dec = -dec;
      return Number.isFinite(dec) ? dec : null;
    }
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  // Parse "28 Dec 2026, 08:47:08" or ISO strings reliably (local wall clock for consistent display)
  function parseTimestamp(raw) {
    const s = String(raw || '').trim();
    if (!s) return NaN;
    const m1 = s.match(/^(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})[,\s]+(\d{1,2}):(\d{2}):(\d{2})$/);
    if (m1) {
      const mon = MONTHS[m1[2].slice(0, 3).toLowerCase()];
      if (mon !== undefined) {
        return new Date(Number(m1[3]), mon, Number(m1[1]), Number(m1[4]), Number(m1[5]), Number(m1[6])).getTime();
      }
    }
    const m2 = s.match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2}):(\d{2})/);
    if (m2) {
      return new Date(Number(m2[1]), Number(m2[2]) - 1, Number(m2[3]), Number(m2[4]), Number(m2[5]), Number(m2[6])).getTime();
    }
    const fallback = Date.parse(s);
    return Number.isFinite(fallback) ? fallback : NaN;
  }

  function cleanWaypointName(raw) {
    const s = String(raw || '').trim();
    if (!s) return 'Unknown';
    return s.replace(/^\d+(?:\.\d+)?\s*nm\s+[NSEW]{1,3}\s+of\s+/i, '').replace(/\s+/g, ' ').trim();
  }

  function normalizeWaypointKey(raw) {
    return cleanWaypointName(raw).toUpperCase();
  }

  function haversineNm(lat1, lon1, lat2, lon2) {
    if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return 0;
    const R_NM = 3440.065;
    const toRad = Math.PI / 180;
    const dLat = (lat2 - lat1) * toRad;
    const dLon = (lon2 - lon1) * toRad;
    const a = Math.sin(dLat / 2) ** 2 +
              Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
    return 2 * R_NM * Math.asin(Math.sqrt(Math.min(1, a)));
  }

  // RFC-4180 CSV parser (handles quoted fields & "" escaped quotes inside DMS coordinates)
  function parseCsvMatrix(text) {
    const src = String(text || '').replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          row.push(field);
          field = '';
        } else if (ch === '\r') {
          if (src[i + 1] === '\n') i++;
          row.push(field);
          field = '';
          if (row.some((c) => c.trim() !== '')) rows.push(row);
          row = [];
        } else if (ch === '\n') {
          row.push(field);
          field = '';
          if (row.some((c) => c.trim() !== '')) rows.push(row);
          row = [];
        } else {
          field += ch;
        }
      }
    }
    row.push(field);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
    return rows;
  }

  function findColIndex(headers, patterns) {
    const norm = headers.map((h) => h.trim().toLowerCase());
    for (const pat of patterns) {
      const idx = norm.findIndex((h) => pat.test(h));
      if (idx !== -1) return idx;
    }
    return -1;
  }

  function calcStats(values) {
    const valid = values.filter((v) => v !== null && v !== undefined && Number.isFinite(v));
    if (valid.length === 0) {
      return { n: 0, mean: null, median: null, std: null, min: null, max: null, rms: null, absMax: null };
    }
    const sorted = [...valid].sort((a, b) => a - b);
    const n = valid.length;
    const sum = valid.reduce((a, b) => a + b, 0);
    const mean = sum / n;
    const mid = Math.floor(n / 2);
    const median = n % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    const variance = n > 1 ? valid.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (n - 1) : 0;
    const std = Math.sqrt(variance);
    const rms = Math.sqrt(valid.reduce((acc, v) => acc + v * v, 0) / n);
    const absMax = Math.max(...valid.map((v) => Math.abs(v)));
    return { n, mean, median, std, min: sorted[0], max: sorted[n - 1], rms, absMax };
  }

  function computeBaselineFromRows(rows) {
    const result = {};
    for (const key of IMU_KEYS) {
      result[key] = calcStats(rows.map((r) => r[key]));
    }
    const mags = rows
      .filter((r) => r.accelMag !== null)
      .map((r) => r.accelMag);
    result.accelMag = calcStats(mags);
    return result;
  }

  // ── Parse V2Track CSV into Structured Dataset ──────────────────────────────
  function parseV2TrackDataset(meta) {
    const matrix = parseCsvMatrix(meta.csv);
    if (matrix.length < 2) {
      throw new Error('CSV must contain a header row and at least one data row.');
    }

    const headers = matrix[0];
    const col = {
      time: findColIndex(headers, [/^time/, /timestamp/, /date/]),
      event: findColIndex(headers, [/^event/, /status/]),
      alt: findColIndex(headers, [/gps\s*alt/, /^alt/]),
      trk: findColIndex(headers, [/^trk/, /track/, /heading/, /cog/]),
      roc: findColIndex(headers, [/^roc/, /climb/, /vsi/]),
      speed: findColIndex(headers, [/^speed/, /^spd/, /kts?$/]),
      pos: findColIndex(headers, [/^position/, /location/, /place/, /waypoint/]),
      lat: findColIndex(headers, [/^lat/]),
      lng: findColIndex(headers, [/^lon/, /^lng/]),
      dist: findColIndex(headers, [/total\s*dist/, /^dist/]),
      method: findColIndex(headers, [/^method/, /source/, /^tx/]),
      accelX: findColIndex(headers, [/^accel\s*x/, /^sl\s*x/, /^ax$/]),
      accelY: findColIndex(headers, [/^accel\s*y/, /^sl\s*y/, /^ay$/]),
      accelZ: findColIndex(headers, [/^accel\s*z/, /^sl\s*z/, /^az$/]),
      gyroX: findColIndex(headers, [/^gyro\s*x/, /^gx$/]),
      gyroY: findColIndex(headers, [/^gyro\s*y/, /^gy$/]),
      gyroZ: findColIndex(headers, [/^gyro\s*z/, /^gz$/]),
      pitch: findColIndex(headers, [/^pitch/]),
      roll: findColIndex(headers, [/^roll/]),
      yaw: findColIndex(headers, [/^yaw/]),
    };

    if (col.time === -1 || (col.speed === -1 && col.alt === -1 && col.accelX === -1)) {
      throw new Error('Unrecognized CSV columns. Expected V2Track headers (Time, Event, GPS Alt, ROC, Speed, AccelX–Z, GyroX–Z, Pitch/Roll/Yaw).');
    }

    const rows = [];
    for (let i = 1; i < matrix.length; i++) {
      const cells = matrix[i];
      const get = (idx) => (idx >= 0 && idx < cells.length ? cells[idx] : '');
      const timeStr = get(col.time).trim();
      const ts = parseTimestamp(timeStr);
      const eventStr = get(col.event).trim();
      const posStr = get(col.pos).trim();
      const accelX = parseNumber(get(col.accelX));
      const accelY = parseNumber(get(col.accelY));
      const accelZ = parseNumber(get(col.accelZ));
      const hasAccel = accelX !== null && accelY !== null && accelZ !== null;
      const gyroX = parseNumber(get(col.gyroX));
      const gyroY = parseNumber(get(col.gyroY));
      const gyroZ = parseNumber(get(col.gyroZ));
      const pitch = parseNumber(get(col.pitch));
      const roll = parseNumber(get(col.roll));
      const yaw = parseNumber(get(col.yaw));

      rows.push({
        idx: i - 1,
        timeStr,
        ts,
        event: eventStr,
        eventLower: eventStr.toLowerCase(),
        alt: parseNumber(get(col.alt)),
        trk: parseNumber(get(col.trk)),
        roc: parseNumber(get(col.roc)),
        speed: parseNumber(get(col.speed)),
        position: posStr,
        wpLabel: cleanWaypointName(posStr),
        wpKey: normalizeWaypointKey(posStr),
        lat: parseCoord(get(col.lat)),
        lng: parseCoord(get(col.lng)),
        totalDist: parseNumber(get(col.dist)),
        method: get(col.method).trim(),
        accelX,
        accelY,
        accelZ,
        accelMag: hasAccel ? Math.sqrt(accelX ** 2 + accelY ** 2 + accelZ ** 2) : null,
        gyroX,
        gyroY,
        gyroZ,
        pitch,
        roll,
        yaw,
        hasImu: hasAccel || gyroX !== null || gyroY !== null || gyroZ !== null || pitch !== null || roll !== null || yaw !== null,
      });
    }

    // Ensure chronological ordering if CSV was exported newest-first
    const validTs = rows.filter((r) => Number.isFinite(r.ts));
    if (validTs.length >= 2 && validTs[0].ts > validTs[validTs.length - 1].ts) {
      rows.reverse();
      rows.forEach((r, i) => { r.idx = i; });
    }

    // Identify stationary stops (contiguous clusters of Stationary / Stopped Moving)
    const stationaryRows = rows.filter((r) => r.eventLower === 'stationary' && r.hasImu);
    const stationaryAndStoppedRows = rows.filter(
      (r) => (r.eventLower === 'stationary' || r.eventLower === 'stopped moving') && r.hasImu
    );

    const stops = [];
    let curStop = null;
    for (const r of rows) {
      if ((r.eventLower === 'stationary' || r.eventLower === 'stopped moving') && r.hasImu) {
        if (!curStop || r.idx - curStop.endIdx > 2) {
          if (curStop) stops.push(curStop);
          curStop = { startIdx: r.idx, endIdx: r.idx, rows: [r], location: r.wpLabel };
        } else {
          curStop.endIdx = r.idx;
          curStop.rows.push(r);
        }
      }
    }
    if (curStop) stops.push(curStop);

    // Detect flight legs (Takeoff → Landing)
    const flights = detectFlightLegs(rows, stops, meta);

    return {
      id: meta.id,
      pilotName: meta.pilotName || 'Unnamed Pilot',
      aircraft: meta.aircraft || '',
      source: meta.source || 'upload',
      fileName: meta.fileName || 'tracker.csv',
      csv: meta.csv,
      rows,
      stationaryCount: stationaryRows.length,
      stoppedCount: stationaryAndStoppedRows.length,
      stops,
      baselines: {
        all_stationary: computeBaselineFromRows(stationaryRows.length ? stationaryRows : stationaryAndStoppedRows),
        stationary_and_stopped: computeBaselineFromRows(stationaryAndStoppedRows.length ? stationaryAndStoppedRows : stationaryRows),
      },
      hasStationaryData: stationaryAndStoppedRows.length > 0,
      flights,
    };
  }

  function detectFlightLegs(rows, stops, meta) {
    const isGround = (r) => r.eventLower === 'stationary' || r.eventLower === 'stopped moving';
    const isTakeoff = (r) => r.eventLower.includes('take off') || r.eventLower.includes('takeoff');
    const isStopped = (r) => r.eventLower === 'stopped moving' || r.eventLower.includes('landing');

    const rawLegs = [];
    let activeStart = -1;
    let sawTakeoffOrCruise = false;

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];

      if (activeStart === -1) {
        if (isTakeoff(r)) {
          // Include immediate preceding Moving row if within 5s at same pad
          let s = i;
          if (i > 0 && rows[i - 1].eventLower === 'moving' &&
              Number.isFinite(r.ts) && Number.isFinite(rows[i - 1].ts) &&
              (r.ts - rows[i - 1].ts) <= 5000) {
            s = i - 1;
          }
          activeStart = s;
          sawTakeoffOrCruise = true;
        } else if (!isGround(r) && ((r.speed !== null && r.speed >= 8) || r.eventLower === 'cruising')) {
          activeStart = i;
          sawTakeoffOrCruise = (r.speed !== null && r.speed >= 20) || r.eventLower === 'cruising';
        }
      } else {
        if (isTakeoff(r) || r.eventLower === 'cruising' || (r.speed !== null && r.speed >= 20)) {
          sawTakeoffOrCruise = true;
        }
        if (isStopped(r)) {
          if (sawTakeoffOrCruise && i - activeStart >= 2) {
            rawLegs.push({ startIdx: activeStart, endIdx: i });
          }
          activeStart = -1;
          sawTakeoffOrCruise = false;
        } else if (r.eventLower === 'stationary') {
          if (sawTakeoffOrCruise && i - 1 - activeStart >= 2) {
            rawLegs.push({ startIdx: activeStart, endIdx: i - 1 });
          }
          activeStart = -1;
          sawTakeoffOrCruise = false;
        } else if (
          i > activeStart &&
          ((r.tripId && rows[i - 1].tripId && r.tripId !== rows[i - 1].tripId) ||
            (Number.isFinite(r.ts) && Number.isFinite(rows[i - 1].ts) && r.ts - rows[i - 1].ts > 20 * 60 * 1000))
        ) {
          if (sawTakeoffOrCruise && i - 1 - activeStart >= 2) {
            rawLegs.push({ startIdx: activeStart, endIdx: i - 1 });
          }
          activeStart = -1;
          sawTakeoffOrCruise = false;
          if (isTakeoff(r) || (!isGround(r) && ((r.speed !== null && r.speed >= 8) || r.eventLower === 'cruising'))) {
            activeStart = i;
            sawTakeoffOrCruise = isTakeoff(r) || r.eventLower === 'cruising' || (r.speed !== null && r.speed >= 20);
          }
        }
      }
    }

    if (activeStart !== -1 && sawTakeoffOrCruise && rows.length - 1 - activeStart >= 2) {
      rawLegs.push({ startIdx: activeStart, endIdx: rows.length - 1 });
    }

    // Fallback: if entire CSV is a single airborne segment without stop markers
    if (rawLegs.length === 0 && rows.length >= 2) {
      rawLegs.push({ startIdx: 0, endIdx: rows.length - 1 });
    }

    return rawLegs.map((leg, legIndex) => {
      const slice = rows.slice(leg.startIdx, leg.endIdx + 1);
      // Compute relative distance & time for every row inside the leg
      const firstDist = slice.find((r) => r.totalDist !== null)?.totalDist ?? 0;
      const startTs = slice.find((r) => Number.isFinite(r.ts))?.ts ?? NaN;
      let cumDist = 0;
      let prevLat = null;
      let prevLng = null;

      const legRows = slice.map((r, localIdx) => {
        if (prevLat !== null && prevLng !== null && r.lat !== null && r.lng !== null) {
          cumDist += haversineNm(prevLat, prevLng, r.lat, r.lng);
        }
        if (r.lat !== null && r.lng !== null) {
          prevLat = r.lat;
          prevLng = r.lng;
        }
        const relNm = r.totalDist !== null ? Math.max(0, r.totalDist - firstDist) : cumDist;
        const relSec = (Number.isFinite(r.ts) && Number.isFinite(startTs)) ? Math.max(0, (r.ts - startTs) / 1000) : localIdx * 15;
        return { ...r, localIdx, relNm, relSec };
      });

      const totalNm = legRows[legRows.length - 1]?.relNm || 0;
      const totalSec = legRows[legRows.length - 1]?.relSec || 0;
      legRows.forEach((r) => {
        r.pct = totalNm > 0 ? Math.min(100, (r.relNm / totalNm) * 100)
              : totalSec > 0 ? Math.min(100, (r.relSec / totalSec) * 100)
              : (legRows.length > 1 ? (r.localIdx / (legRows.length - 1)) * 100 : 0);
      });

      const fromRow = legRows.find((r) => r.position) || legRows[0];
      const toRow = [...legRows].reverse().find((r) => r.position) || legRows[legRows.length - 1];
      const fromLabel = fromRow.wpLabel;
      const toLabel = toRow.wpLabel;
      const fromKey = fromRow.wpKey;
      const toKey = toRow.wpKey;
      const sectorKey = `${fromKey}__TO__${toKey}`;
      const sectorLabel = `${fromLabel} → ${toLabel}`;

      // Nearest stationary stop before this leg (fallback: first stop after)
      let nearestStop = null;
      for (const st of stops) {
        if (st.endIdx <= leg.startIdx) nearestStop = st;
      }
      if (!nearestStop && stops.length > 0) nearestStop = stops[0];

      // Unique ordered waypoints in this leg
      const waypoints = [];
      for (const r of legRows) {
        if (!r.wpKey) continue;
        const last = waypoints[waypoints.length - 1];
        if (!last || last.key !== r.wpKey) {
          waypoints.push({ key: r.wpKey, label: r.wpLabel, pct: r.pct, nm: r.relNm, localIdx: r.localIdx });
        }
      }

      const speeds = legRows.map((r) => r.speed).filter((v) => v !== null && v > 0);
      const avgSpeed = speeds.length ? speeds.reduce((a, b) => a + b, 0) / speeds.length : null;

      return {
        id: `${meta.id}::leg${legIndex + 1}`,
        datasetId: meta.id,
        legNumber: legIndex + 1,
        fromLabel,
        toLabel,
        fromKey,
        toKey,
        sectorKey,
        sectorLabel,
        startTs,
        endTs: legRows[legRows.length - 1]?.ts ?? NaN,
        dateLabel: fmtDateShort(startTs),
        startTimeLabel: fmtTimeShort(startTs, legRows[0]?.timeStr),
        endTimeLabel: fmtTimeShort(legRows[legRows.length - 1]?.ts, legRows[legRows.length - 1]?.timeStr),
        durationSec: totalSec,
        distanceNm: totalNm,
        avgSpeed,
        rows: legRows,
        waypoints,
        nearestBaseline: nearestStop ? computeBaselineFromRows(nearestStop.rows) : null,
        nearestStopLabel: nearestStop ? nearestStop.location : null,
      };
    });
  }

  // ── Baseline Helpers ───────────────────────────────────────────────────────
  function getDatasetById(id) {
    return state.datasets.find((d) => d.id === id) || null;
  }

  function getFlightBaseline(flight) {
    const ds = getDatasetById(flight.datasetId);
    if (!ds) return null;
    if (state.baselineScope === 'nearest_stationary' && flight.nearestBaseline) {
      return flight.nearestBaseline;
    }
    if (state.baselineScope === 'stationary_and_stopped') {
      return ds.baselines.stationary_and_stopped;
    }
    return ds.baselines.all_stationary;
  }

  function getBaselineOffset(baseline, key) {
    if (!baseline || !baseline[key]) return 0;
    const stat = state.baselineStat === 'mean' ? baseline[key].mean : baseline[key].median;
    return Number.isFinite(stat) ? stat : 0;
  }

  function getBaselineStd(baseline, key) {
    if (!baseline || !baseline[key]) return 0;
    return Number.isFinite(baseline[key].std) ? baseline[key].std : 0;
  }

  function getFlightColor(flightId) {
    const idx = state.selectedFlightIds.indexOf(flightId);
    if (idx >= 0) return PALETTE[idx % PALETTE.length];
    const allIdx = state.allFlights.findIndex((f) => f.id === flightId);
    return PALETTE[Math.max(0, allIdx) % PALETTE.length];
  }

  function getFlightDisplayLabel(flight) {
    const ds = getDatasetById(flight.datasetId);
    const pilot = ds ? ds.pilotName : 'Pilot';
    // Include time if same pilot has multiple flights in the comparison
    const samePilotCount = state.selectedFlightIds
      .map((id) => state.allFlights.find((f) => f.id === id))
      .filter((f) => f && f.datasetId === flight.datasetId).length;
    if (samePilotCount > 1) {
      return `${pilot} · Leg ${flight.legNumber} (${flight.startTimeLabel.slice(0, 5)})`;
    }
    return `${pilot} (${flight.startTimeLabel.slice(0, 5)})`;
  }

  function getSelectedFlights() {
    return state.selectedFlightIds
      .map((id) => state.allFlights.find((f) => f.id === id))
      .filter(Boolean);
  }

  // ── IndexedDB Persistence ──────────────────────────────────────────────────
  function openDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(DB_STORE)) {
          db.createObjectStore(DB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveDatasetToDb(ds) {
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).put({
          id: ds.id,
          pilotName: ds.pilotName,
          aircraft: ds.aircraft,
          source: ds.source,
          fileName: ds.fileName,
          csv: ds.csv,
        });
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Non-fatal if storage is blocked
    }
  }

  async function deleteDatasetFromDb(id) {
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).delete(id);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Ignore
    }
  }

  async function loadDatasetsFromDb() {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readonly');
        const req = tx.objectStore(DB_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return [];
    }
  }

  async function clearDb() {
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).clear();
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Ignore
    }
  }

  // ── Rebuild All Flights & Auto-select Best Sector ──────────────────────────
  function rebuildFlightsIndex() {
    state.allFlights = state.datasets
      .flatMap((ds) => ds.flights)
      .sort((a, b) => (a.startTs || 0) - (b.startTs || 0));

    // Prune deleted flight IDs
    const validIds = new Set(state.allFlights.map((f) => f.id));
    state.selectedFlightIds = state.selectedFlightIds.filter((id) => validIds.has(id));
  }

  function autoSelectBestSector() {
    const counts = new Map();
    for (const f of state.allFlights) {
      counts.set(f.sectorKey, (counts.get(f.sectorKey) || 0) + 1);
    }
    let bestKey = '';
    let bestCount = 0;
    for (const [k, c] of counts.entries()) {
      if (c > bestCount) {
        bestCount = c;
        bestKey = k;
      }
    }
    state.sectorKey = bestKey || (state.allFlights[0]?.sectorKey ?? '__ALL__');
    state.selectedFlightIds = state.allFlights
      .filter((f) => f.sectorKey === state.sectorKey)
      .slice(0, 6)
      .map((f) => f.id);
    resetSectionWindowToFull();
  }

  function resetSectionWindowToFull() {
    state.sliceMode = 'waypoint';
    state.rangeStartPct = 0;
    state.rangeEndPct = 100;
    state.fromWpKey = '';
    state.toWpKey = '';
    state.manualOverrides = {};
  }

  // ── Section Slicing ────────────────────────────────────────────────────────
  function getCommonWaypoints(flights) {
    if (flights.length === 0) return [];
    // Use first selected flight as route order anchor
    const anchor = flights[0];
    const seen = new Set();
    const list = [];
    for (const wp of anchor.waypoints) {
      if (!seen.has(wp.key)) {
        seen.add(wp.key);
        const matchCount = flights.filter((f) => f.waypoints.some((w) => w.key === wp.key)).length;
        list.push({
          key: wp.key,
          label: wp.label,
          pct: wp.pct,
          matchCount,
          isCommon: matchCount === flights.length,
        });
      }
    }
    return list;
  }

  function sliceFlightRows(flight) {
    const rows = flight.rows;
    if (!rows.length) return { rows: [], startIdx: 0, endIdx: 0, matchMethod: 'empty' };

    let startIdx = 0;
    let endIdx = rows.length - 1;
    let matchMethod = 'full';

    const override = state.manualOverrides[flight.id];
    if (override && override.startIdx !== undefined && override.endIdx !== undefined) {
      startIdx = Math.max(0, Math.min(rows.length - 1, override.startIdx));
      endIdx = Math.max(startIdx, Math.min(rows.length - 1, override.endIdx));
      matchMethod = 'manual';
    } else if (state.sliceMode === 'waypoint' && (state.fromWpKey || state.toWpKey)) {
      const fIdx = state.fromWpKey ? rows.findIndex((r) => r.wpKey === state.fromWpKey) : 0;
      let tIdx = -1;
      if (state.toWpKey) {
        const searchFrom = fIdx >= 0 ? fIdx : 0;
        for (let i = rows.length - 1; i >= searchFrom; i--) {
          if (rows[i].wpKey === state.toWpKey) {
            tIdx = i;
            break;
          }
        }
      } else {
        tIdx = rows.length - 1;
      }

      if (fIdx >= 0 && tIdx >= fIdx) {
        startIdx = fIdx;
        endIdx = tIdx;
        matchMethod = 'waypoint';
      } else {
        // Fallback to % distance window
        startIdx = rows.findIndex((r) => r.pct >= state.rangeStartPct);
        if (startIdx === -1) startIdx = 0;
        for (let i = rows.length - 1; i >= startIdx; i--) {
          if (rows[i].pct <= state.rangeEndPct) {
            endIdx = i;
            break;
          }
        }
        matchMethod = 'pct-fallback';
      }
    } else if (state.rangeStartPct > 0 || state.rangeEndPct < 100) {
      startIdx = rows.findIndex((r) => r.pct >= state.rangeStartPct);
      if (startIdx === -1) startIdx = 0;
      endIdx = rows.length - 1;
      for (let i = rows.length - 1; i >= startIdx; i--) {
        if (rows[i].pct <= state.rangeEndPct) {
          endIdx = i;
          break;
        }
      }
      if (endIdx < startIdx) endIdx = startIdx;
      matchMethod = 'pct';
    }

    const rawSlice = rows.slice(startIdx, endIdx + 1);
    const baseNm = rawSlice[0]?.relNm ?? 0;
    const baseSec = rawSlice[0]?.relSec ?? 0;
    const spanNm = (rawSlice[rawSlice.length - 1]?.relNm ?? baseNm) - baseNm;
    const spanSec = (rawSlice[rawSlice.length - 1]?.relSec ?? baseSec) - baseSec;
    const baseline = getFlightBaseline(flight);

    const processed = rawSlice.map((r, i) => {
      const secNm = Math.max(0, r.relNm - baseNm);
      const secSec = Math.max(0, r.relSec - baseSec);
      const secPct = spanNm > 0 ? Math.min(100, (secNm / spanNm) * 100)
                   : spanSec > 0 ? Math.min(100, (secSec / spanSec) * 100)
                   : (rawSlice.length > 1 ? (i / (rawSlice.length - 1)) * 100 : 0);

      const out = {
        ...r,
        secNm,
        secSec,
        secPct,
        flightId: flight.id,
        baseline,
      };

      for (const key of [...IMU_KEYS, 'accelMag']) {
        const offset = getBaselineOffset(baseline, key);
        out[`${key}_adj`] = r[key] !== null ? r[key] - offset : null;
      }
      return out;
    });

    return {
      rows: processed,
      startIdx,
      endIdx,
      matchMethod,
      distanceNm: Math.max(0, spanNm),
      durationSec: Math.max(0, spanSec),
      baseline,
    };
  }

  function applyMovingAverage(points, windowSize = 3) {
    if (!state.smooth || points.length < windowSize) return points;
    const half = Math.floor(windowSize / 2);
    return points.map((pt, i) => {
      if (pt.y === null || pt.y === undefined) return pt;
      let sum = 0;
      let cnt = 0;
      for (let j = Math.max(0, i - half); j <= Math.min(points.length - 1, i + half); j++) {
        if (points[j].y !== null && points[j].y !== undefined && Number.isFinite(points[j].y)) {
          sum += points[j].y;
          cnt++;
        }
      }
      return { ...pt, y: cnt > 0 ? sum / cnt : pt.y };
    });
  }

  // ── Build Dataset from Live V2Track API Rows ──────────────────────────────
  // Group by aircraft FIRST so Takeoff/Cruise/Landing stay contiguous even if
  // one point has a blank pilot name, then assign each leg its true pilot name.
  function buildDatasetsFromApiRows(apiRows) {
    const byAircraft = new Map();
    for (const raw of apiRows || []) {
      const aircraft = String(raw.aircraft || raw.unitId || 'V2Track').trim();
      if (!byAircraft.has(aircraft)) byAircraft.set(aircraft, []);
      byAircraft.get(aircraft).push(raw);
    }

    const byPilotAircraft = new Map();
    for (const [aircraft, rawList] of byAircraft.entries()) {
      rawList.sort((a, b) => (a.tsMs || 0) - (b.tsMs || 0) || (a.seq || 0) - (b.seq || 0));
      const rows = rawList.map((r, i) => {
        const accelX = r.accelX !== null && r.accelX !== undefined ? Number(r.accelX) : null;
        const accelY = r.accelY !== null && r.accelY !== undefined ? Number(r.accelY) : null;
        const accelZ = r.accelZ !== null && r.accelZ !== undefined ? Number(r.accelZ) : null;
        const hasAccel = accelX !== null && accelY !== null && accelZ !== null;
        const gyroX = r.gyroX !== null && r.gyroX !== undefined ? Number(r.gyroX) : null;
        const gyroY = r.gyroY !== null && r.gyroY !== undefined ? Number(r.gyroY) : null;
        const gyroZ = r.gyroZ !== null && r.gyroZ !== undefined ? Number(r.gyroZ) : null;
        const pitch = r.pitch !== null && r.pitch !== undefined ? Number(r.pitch) : null;
        const roll = r.roll !== null && r.roll !== undefined ? Number(r.roll) : null;
        const yaw = r.yaw !== null && r.yaw !== undefined ? Number(r.yaw) : null;
        const eventStr = String(r.event || '');
        const posStr = String(r.position || '');
        return {
          idx: i,
          timeStr: r.timeDisplay || r.posTime || '',
          ts: Number(r.tsMs),
          event: eventStr,
          eventLower: eventStr.toLowerCase(),
          tripId: r.tripId || 0,
          pilot: String(r.pilot || 'Unassigned').trim() || 'Unassigned',
          alt: r.alt !== null && r.alt !== undefined ? Number(r.alt) : null,
          trk: r.trk !== null && r.trk !== undefined ? Number(r.trk) : null,
          roc: r.roc !== null && r.roc !== undefined ? Number(r.roc) : null,
          speed: r.spd !== null && r.spd !== undefined ? Number(r.spd) : null,
          position: posStr,
          wpLabel: cleanWaypointName(posStr),
          wpKey: normalizeWaypointKey(posStr),
          lat: Number.isFinite(Number(r.lat)) ? Number(r.lat) : null,
          lng: Number.isFinite(Number(r.lng)) ? Number(r.lng) : null,
          totalDist: null,
          method: String(r.method || 'V2Track'),
          accelX,
          accelY,
          accelZ,
          accelMag: hasAccel ? Math.sqrt(accelX ** 2 + accelY ** 2 + accelZ ** 2) : null,
          gyroX,
          gyroY,
          gyroZ,
          pitch,
          roll,
          yaw,
          hasImu: hasAccel || gyroX !== null || gyroY !== null || gyroZ !== null || pitch !== null || roll !== null || yaw !== null,
        };
      });

      const stationaryRows = rows.filter((r) => r.eventLower === 'stationary' && r.hasImu);
      const stationaryAndStoppedRows = rows.filter(
        (r) => (r.eventLower === 'stationary' || r.eventLower === 'stopped moving') && r.hasImu
      );
      const stops = [];
      let curStop = null;
      for (const r of rows) {
        if ((r.eventLower === 'stationary' || r.eventLower === 'stopped moving') && r.hasImu) {
          if (!curStop || r.idx - curStop.endIdx > 2) {
            if (curStop) stops.push(curStop);
            curStop = { startIdx: r.idx, endIdx: r.idx, rows: [r], location: r.wpLabel };
          } else {
            curStop.endIdx = r.idx;
            curStop.rows.push(r);
          }
        }
      }
      if (curStop) stops.push(curStop);

      const acLegs = detectFlightLegs(rows, stops, { id: `api-${aircraft.replace(/[^a-zA-Z0-9_-]/g, '_')}` });

      for (const leg of acLegs) {
        // Assign leg's pilot strictly from points inside this exact leg
        const counts = new Map();
        for (const r of leg.rows) {
          if (r.pilot && r.pilot !== 'Unassigned') {
            counts.set(r.pilot, (counts.get(r.pilot) || 0) + 1);
          }
        }
        let legPilot = 'Unassigned';
        let maxCnt = 0;
        for (const [p, c] of counts.entries()) {
          if (c > maxCnt) { maxCnt = c; legPilot = p; }
        }
        const key = `${legPilot}__${aircraft}`;
        const dsId = `api-${key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
        leg.datasetId = dsId;
        leg.id = `${dsId}::leg${leg.legNumber}`;
        if (!byPilotAircraft.has(key)) {
          byPilotAircraft.set(key, {
            id: dsId,
            pilotName: legPilot,
            aircraft,
            source: 'api',
            fileName: `Live V2Track API (${aircraft})`,
            csv: '',
            rows: [],
            stationaryCount: stationaryRows.length,
            stoppedCount: stationaryAndStoppedRows.length,
            stops,
            baselines: {
              all_stationary: computeBaselineFromRows(stationaryRows.length ? stationaryRows : stationaryAndStoppedRows),
              stationary_and_stopped: computeBaselineFromRows(stationaryAndStoppedRows.length ? stationaryAndStoppedRows : stationaryRows),
            },
            hasStationaryData: stationaryAndStoppedRows.length > 0,
            flights: [],
          });
        }
        const entry = byPilotAircraft.get(key);
        entry.flights.push(leg);
        entry.rows.push(...leg.rows);
      }
    }

    return Array.from(byPilotAircraft.values()).sort((a, b) => {
      if (a.pilotName === 'Unassigned' && b.pilotName !== 'Unassigned') return 1;
      if (b.pilotName === 'Unassigned' && a.pilotName !== 'Unassigned') return -1;
      return a.pilotName.localeCompare(b.pilotName) || a.aircraft.localeCompare(b.aircraft);
    });
  }

  // ── Rendering: Roster ──────────────────────────────────────────────────────
  function renderRoster() {
    const container = document.getElementById('rosterList');
    const pill = document.getElementById('rosterSummaryPill');
    const liveBadge = document.getElementById('liveSourceBadge');
    const apiCount = state.datasets.filter((d) => d.source === 'api').length;
    const csvCount = state.datasets.filter((d) => d.source !== 'api').length;

    if (liveBadge) {
      if (state.apiStatus === 'live') {
        liveBadge.textContent = 'Live V2Track API';
        liveBadge.className = 'source-badge live';
      } else if (state.apiStatus === 'auth') {
        liveBadge.textContent = 'Sign in required';
        liveBadge.className = 'source-badge auth';
      } else if (state.apiStatus === 'error') {
        liveBadge.textContent = 'API Error';
        liveBadge.className = 'source-badge error';
      } else {
        liveBadge.textContent = 'Connecting…';
        liveBadge.className = 'source-badge';
      }
    }

    const totalPts = state.datasets.reduce((sum, d) => sum + d.rows.length, 0);
    pill.textContent = state.apiStatus === 'auth' && csvCount === 0
      ? 'Sign in required for V2Track API'
      : `${state.datasets.length} pilot stream${state.datasets.length === 1 ? '' : 's'} · ${state.allFlights.length} flight leg${state.allFlights.length === 1 ? '' : 's'} (${totalPts} pts)`;

    if (state.datasets.length === 0) {
      container.innerHTML = state.apiStatus === 'loading'
        ? `<div class="empty-state" style="width:100%">Fetching live telemetry from V2Track API…</div>`
        : `<div class="empty-state" style="width:100%">No flights returned for this date range/filter. Try a wider date range or click <strong>↻ Sync Live</strong>.</div>`;
      return;
    }

    container.innerHTML = state.datasets.map((ds, idx) => {
      const color = PALETTE[idx % PALETTE.length];
      const badge = ds.source === 'api'
        ? `<span class="roster-badge" style="background:var(--green-bg);color:var(--green);">Live API</span>`
        : `<span class="roster-badge">CSV</span>`;
      const actions = ds.source === 'api'
        ? ''
        : `<div class="roster-actions">
            <button type="button" class="icon-btn" data-action="rename" data-id="${escapeHtml(ds.id)}" title="Rename pilot">✎</button>
            <button type="button" class="icon-btn danger" data-action="delete" data-id="${escapeHtml(ds.id)}" title="Remove CSV">×</button>
          </div>`;
      const statSub = ds.stationaryCount > 0 ? ` · ${ds.stationaryCount} stationary pts` : ` · ${ds.rows.length} pts`;
      return `
        <div class="roster-chip">
          <span class="roster-dot" style="background:${color}"></span>
          <div class="roster-meta">
            <span class="roster-name" title="${escapeHtml(ds.fileName)}">${escapeHtml(ds.pilotName)} ${badge}</span>
            <span class="roster-sub">${ds.flights.length} leg${ds.flights.length === 1 ? '' : 's'}${statSub}${ds.aircraft ? ` · ${escapeHtml(ds.aircraft)}` : ''}</span>
          </div>
          ${actions}
        </div>
      `;
    }).join('');

    // Keep track of API vs CSV in notice if user has mixed sources
    void apiCount;
  }

  // ── Rendering: Sector Selector & Flight List ───────────────────────────────
  function renderSectorControls() {
    const select = document.getElementById('sectorSelect');
    const sectorMap = new Map();

    for (const f of state.allFlights) {
      if (!sectorMap.has(f.sectorKey)) {
        sectorMap.set(f.sectorKey, { key: f.sectorKey, label: f.sectorLabel, count: 0 });
      }
      sectorMap.get(f.sectorKey).count++;
    }

    const sorted = Array.from(sectorMap.values()).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

    const options = sorted.map((s) =>
      `<option value="${escapeHtml(s.key)}" ${!state.showAllSectors && s.key === state.sectorKey ? 'selected' : ''}>${escapeHtml(s.label)} (${s.count} flight${s.count === 1 ? '' : 's'})</option>`
    );
    options.push(`<option value="__ALL__" ${state.showAllSectors ? 'selected' : ''}>All sectors (${state.allFlights.length} flights)</option>`);
    select.innerHTML = options.join('');

    const visibleFlights = state.showAllSectors
      ? state.allFlights
      : state.allFlights.filter((f) => f.sectorKey === state.sectorKey);

    const listEl = document.getElementById('flightList');
    if (visibleFlights.length === 0) {
      listEl.innerHTML = `<div class="empty-state">No flights found for this sector.</div>`;
      return;
    }

    listEl.innerHTML = visibleFlights.map((f) => {
      const ds = getDatasetById(f.datasetId);
      const checked = state.selectedFlightIds.includes(f.id);
      const swatch = checked ? getFlightColor(f.id) : '#cbd5e1';
      return `
        <label class="flight-item ${checked ? 'selected' : ''}">
          <input type="checkbox" data-flight-id="${escapeHtml(f.id)}" ${checked ? 'checked' : ''} />
          <span class="flight-swatch" style="background:${swatch}"></span>
          <div class="flight-info">
            <div class="flight-title">
              <span>${escapeHtml(ds ? ds.pilotName : 'Pilot')}</span>
              <span class="muted small">· Leg ${f.legNumber}</span>
              ${state.showAllSectors ? `<span class="roster-badge">${escapeHtml(f.sectorLabel)}</span>` : ''}
            </div>
            <div class="flight-stats">
              ${escapeHtml(f.dateLabel)} · ${escapeHtml(f.startTimeLabel.slice(0, 5))}–${escapeHtml(f.endTimeLabel.slice(0, 5))}
              · ${fmtDuration(f.durationSec)} · ${fmt(f.distanceNm, 2)} nm · Avg ${fmt(f.avgSpeed, 0)} kt
            </div>
          </div>
        </label>
      `;
    }).join('');
  }

  // ── Rendering: Section-to-Section Picker ───────────────────────────────────
  function renderSectionPicker() {
    const flights = getSelectedFlights();
    const fromSel = document.getElementById('sectionFromSelect');
    const toSel = document.getElementById('sectionToSelect');
    const infoEl = document.getElementById('rangeMatchInfo');

    const wps = getCommonWaypoints(flights);
    if (wps.length === 0) {
      fromSel.innerHTML = `<option value="">—</option>`;
      toSel.innerHTML = `<option value="">—</option>`;
      infoEl.textContent = 'Select a flight first';
      updateDualRangeUI();
      renderManualOverrides(flights);
      return;
    }

    const activeFrom = state.fromWpKey || wps[0].key;
    const activeTo = state.toWpKey || wps[wps.length - 1].key;

    fromSel.innerHTML = wps.map((wp) => {
      const commonTag = flights.length > 1 ? (wp.isCommon ? ' ✓' : ` (${wp.matchCount}/${flights.length})`) : '';
      return `<option value="${escapeHtml(wp.key)}" ${wp.key === activeFrom ? 'selected' : ''}>${escapeHtml(wp.label)} (${Math.round(wp.pct)}%)${commonTag}</option>`;
    }).join('');

    toSel.innerHTML = wps.map((wp) => {
      const commonTag = flights.length > 1 ? (wp.isCommon ? ' ✓' : ` (${wp.matchCount}/${flights.length})`) : '';
      return `<option value="${escapeHtml(wp.key)}" ${wp.key === activeTo ? 'selected' : ''}>${escapeHtml(wp.label)} (${Math.round(wp.pct)}%)${commonTag}</option>`;
    }).join('');

    const sliceInfos = flights.map((f) => sliceFlightRows(f));
    const fallbackCount = sliceInfos.filter((s) => s.matchMethod === 'pct-fallback').length;
    const manualCount = sliceInfos.filter((s) => s.matchMethod === 'manual').length;
    if (manualCount > 0) {
      infoEl.textContent = `Manual row override active for ${manualCount} flight${manualCount > 1 ? 's' : ''}`;
    } else if (fallbackCount > 0) {
      infoEl.textContent = `${fallbackCount} flight${fallbackCount > 1 ? 's' : ''} aligned by % distance`;
    } else if (state.sliceMode === 'pct') {
      infoEl.textContent = `Custom distance slice (${state.rangeStartPct}%–${state.rangeEndPct}%)`;
    } else {
      infoEl.textContent = `Waypoint-matched across ${flights.length} flight${flights.length === 1 ? '' : 's'}`;
    }

    updateDualRangeUI();
    renderManualOverrides(flights);
  }

  function updateDualRangeUI() {
    const startSlider = document.getElementById('rangeStartSlider');
    const endSlider = document.getElementById('rangeEndSlider');
    const fill = document.getElementById('dualRangeFill');
    const startLbl = document.getElementById('rangeStartLabel');
    const endLbl = document.getElementById('rangeEndLabel');

    startSlider.value = state.rangeStartPct;
    endSlider.value = state.rangeEndPct;
    fill.style.left = `${state.rangeStartPct}%`;
    fill.style.right = `${100 - state.rangeEndPct}%`;
    startLbl.textContent = `${Math.round(state.rangeStartPct)}%`;
    endLbl.textContent = `${Math.round(state.rangeEndPct)}%`;
  }

  function renderManualOverrides(flights) {
    const body = document.getElementById('manualOverrideList');
    if (flights.length === 0) {
      body.innerHTML = `<span class="muted small">Select flights to override individual start/end rows.</span>`;
      return;
    }

    body.innerHTML = flights.map((f) => {
      const slice = sliceFlightRows(f);
      const color = getFlightColor(f.id);
      const optsStart = f.rows.map((r, i) =>
        `<option value="${i}" ${i === slice.startIdx ? 'selected' : ''}>${escapeHtml(fmtTimeShort(r.ts, r.timeStr))} · ${escapeHtml(r.wpLabel)} · ${fmt(r.alt, 0)}ft</option>`
      ).join('');
      const optsEnd = f.rows.map((r, i) =>
        `<option value="${i}" ${i === slice.endIdx ? 'selected' : ''}>${escapeHtml(fmtTimeShort(r.ts, r.timeStr))} · ${escapeHtml(r.wpLabel)} · ${fmt(r.alt, 0)}ft</option>`
      ).join('');
      return `
        <div class="override-row">
          <div class="pilot-col-head" style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            <span class="swatch-dot" style="background:${color}"></span>
            <span title="${escapeHtml(getFlightDisplayLabel(f))}">${escapeHtml(getFlightDisplayLabel(f))}</span>
          </div>
          <select data-override-start="${escapeHtml(f.id)}">${optsStart}</select>
          <span class="muted small">→</span>
          <select data-override-end="${escapeHtml(f.id)}">${optsEnd}</select>
        </div>
      `;
    }).join('');
  }

  // ── Rendering: Stationary Baseline Table ───────────────────────────────────
  function renderBaselineSection() {
    const hint = document.getElementById('baselineHint');
    const isAdj = state.valueMode === 'adjusted';
    hint.innerHTML = isAdj
      ? `Showing <strong>Δ from stationary</strong> (${state.baselineStat}, ${state.baselineScope.replace(/_/g, ' ')}) — mount tilt &amp; sensor bias removed`
      : `Showing <strong>raw V2Track values</strong> without subtracting stationary baseline`;

    // Update mode labels & badges
    document.getElementById('accelModeLabel').textContent = isAdj ? 'Baseline-adjusted (Δg from stationary)' : 'Raw sensor values (g)';
    document.getElementById('gyroModeLabel').textContent = isAdj ? 'Baseline-adjusted (Δ°/s from stationary)' : 'Raw sensor values (°/s)';
    document.getElementById('attitudeModeLabel').textContent = isAdj ? 'Baseline-adjusted (Δ° from stationary)' : 'Raw sensor values (°)';

    document.querySelectorAll('.unit-badge[data-unit="g"]').forEach((el) => { el.textContent = isAdj ? 'Δg' : 'g'; });
    document.querySelectorAll('.unit-badge[data-unit="deg/s"]').forEach((el) => { el.textContent = isAdj ? 'Δ°/s' : '°/s'; });
    document.querySelectorAll('.unit-badge[data-unit="deg"]').forEach((el) => { el.textContent = isAdj ? 'Δ°' : '°'; });

    const table = document.getElementById('baselineTable');
    const flights = getSelectedFlights();
    const entries = state.baselineScope === 'nearest_stationary' && flights.length > 0
      ? flights.map((f) => ({
          label: `${getFlightDisplayLabel(f)} (${f.nearestStopLabel || 'nearest stop'})`,
          baseline: getFlightBaseline(f),
          color: getFlightColor(f.id),
        }))
      : state.datasets.map((ds, idx) => ({
          label: ds.pilotName,
          baseline: state.baselineScope === 'stationary_and_stopped' ? ds.baselines.stationary_and_stopped : ds.baselines.all_stationary,
          color: PALETTE[idx % PALETTE.length],
        }));

    if (entries.length === 0) {
      table.innerHTML = `<tr><td class="muted">No datasets loaded.</td></tr>`;
      return;
    }

    const headCols = IMU_KEYS.map((k) => `<th class="num">${IMU_META[k].label}<br/><span style="font-weight:400">${IMU_META[k].unit}</span></th>`).join('');
    const rowsHtml = entries.map((e) => {
      const n = e.baseline?.accelX?.n || 0;
      const cols = IMU_KEYS.map((k) => {
        const s = e.baseline?.[k];
        if (!s || s.n === 0) return `<td class="num">—</td>`;
        const center = state.baselineStat === 'mean' ? s.mean : s.median;
        const d = IMU_META[k].digits;
        return `<td class="num" title="Min ${fmt(s.min, d)} · Max ${fmt(s.max, d)} · n=${s.n}">
          ${fmtSigned(center, d)}<span class="kpi-sub">±${fmt(s.std, d)}</span>
        </td>`;
      }).join('');
      return `
        <tr>
          <td>
            <span class="pilot-col-head">
              <span class="swatch-dot" style="background:${e.color}"></span>
              <strong>${escapeHtml(e.label)}</strong>
              <span class="muted small">(n=${n})</span>
            </span>
          </td>
          ${cols}
        </tr>
      `;
    }).join('');

    table.innerHTML = `
      <thead><tr><th>Pilot / Baseline Source</th>${headCols}</tr></thead>
      <tbody>${rowsHtml}</tbody>
    `;
  }

  // ── Rendering: KPI Comparison Table ────────────────────────────────────────
  function renderKpiTable(slices) {
    const flights = slices.map((s) => s.flight);
    const sub = document.getElementById('sectionSummarySub');
    const legend = document.getElementById('activePilotLegend');
    const table = document.getElementById('kpiTable');

    if (flights.length === 0) {
      sub.textContent = 'Select at least one flight above to compare telemetry.';
      legend.innerHTML = '';
      table.innerHTML = '';
      return;
    }

    const firstRows = slices[0].slice.rows;
    const fromTxt = firstRows[0]?.wpLabel || 'Start';
    const toTxt = firstRows[firstRows.length - 1]?.wpLabel || 'End';
    const modeTxt = state.valueMode === 'adjusted' ? 'Baseline-adjusted Δ from stationary' : 'Raw values';
    sub.textContent = `Section: ${fromTxt} → ${toTxt} · ${modeTxt} · ${flights.length} flight${flights.length === 1 ? '' : 's'} selected`;

    legend.innerHTML = flights.map((f) => `
      <span class="legend-item">
        <span class="swatch-dot" style="background:${getFlightColor(f.id)}"></span>
        <span>${escapeHtml(getFlightDisplayLabel(f))}</span>
      </span>
    `).join('');

    const statsPerFlight = slices.map(({ flight, slice }) => {
      const rs = slice.rows;
      const altStart = rs.find((r) => r.alt !== null)?.alt ?? null;
      const altEnd = [...rs].reverse().find((r) => r.alt !== null)?.alt ?? null;
      const val = (k) => rs.map((r) => state.valueMode === 'adjusted' ? r[`${k}_adj`] : r[k]);
      return {
        flight,
        slice,
        points: rs.length,
        durationSec: slice.durationSec,
        distanceNm: slice.distanceNm,
        altDelta: (altStart !== null && altEnd !== null) ? altEnd - altStart : null,
        speed: calcStats(rs.map((r) => r.speed)),
        roc: calcStats(rs.map((r) => r.roc)),
        accelX: calcStats(val('accelX')),
        accelY: calcStats(val('accelY')),
        accelZ: calcStats(val('accelZ')),
        accelMag: calcStats(val('accelMag')),
        gyroX: calcStats(val('gyroX')),
        gyroY: calcStats(val('gyroY')),
        gyroZ: calcStats(val('gyroZ')),
        pitch: calcStats(val('pitch')),
        roll: calcStats(val('roll')),
        yaw: calcStats(val('yaw')),
      };
    });

    const showDelta = statsPerFlight.length === 2;
    const isAdj = state.valueMode === 'adjusted';
    const gU = isAdj ? 'Δg' : 'g';
    const gyU = isAdj ? 'Δ°/s' : '°/s';
    const dU = isAdj ? 'Δ°' : '°';

    const metricRows = [
      { group: 'Section Overview' },
      { label: 'Duration', get: (s) => s.durationSec, render: (s) => fmtDuration(s.durationSec), diff: (a, b) => `${fmtSigned(a - b, 0)} s` },
      { label: 'Distance (nm)', get: (s) => s.distanceNm, render: (s) => fmt(s.distanceNm, 2), diff: (a, b) => fmtSigned(a - b, 2) },
      { label: 'Altitude Δ (ft)', get: (s) => s.altDelta, render: (s) => fmtSigned(s.altDelta, 0), diff: (a, b) => fmtSigned(a - b, 0) },
      { label: 'Samples (pts)', get: (s) => s.points, render: (s) => String(s.points), diff: (a, b) => fmtSigned(a - b, 0) },

      { group: 'Speed & Climb' },
      { label: 'Avg Speed (kt)', get: (s) => s.speed.mean, render: (s) => `${fmt(s.speed.mean, 1)}<span class="kpi-sub">min ${fmt(s.speed.min, 0)} / max ${fmt(s.speed.max, 0)}</span>`, diff: (a, b) => `${fmtSigned(a - b, 1)} kt` },
      { label: 'Max Speed (kt)', get: (s) => s.speed.max, render: (s) => fmt(s.speed.max, 0), diff: (a, b) => `${fmtSigned(a - b, 0)} kt` },
      { label: 'Avg ROC (ft/min)', get: (s) => s.roc.mean, render: (s) => `${fmtSigned(s.roc.mean, 0)}<span class="kpi-sub">min ${fmtSigned(s.roc.min, 0)} / max ${fmtSigned(s.roc.max, 0)}</span>`, diff: (a, b) => fmtSigned(a - b, 0) },
      { label: 'Peak Climb / Descent (ft/min)', get: (s) => s.roc.absMax, render: (s) => `+${fmt(Math.max(0, s.roc.max || 0), 0)} / ${fmt(Math.min(0, s.roc.min || 0), 0)}`, diff: (a, b) => `${fmtSigned(a - b, 0)} |pk|` },

      { group: `Accelerometer (${gU})` },
      { label: `Accel X RMS / Peak (${gU})`, get: (s) => s.accelX.rms, render: (s) => `${fmt(s.accelX.rms, 2)}<span class="kpi-sub">pk ${fmtSigned(s.accelX.min, 2)}..${fmtSigned(s.accelX.max, 2)}</span>`, diff: (a, b) => fmtSigned(a - b, 2) },
      { label: `Accel Y RMS / Peak (${gU})`, get: (s) => s.accelY.rms, render: (s) => `${fmt(s.accelY.rms, 2)}<span class="kpi-sub">pk ${fmtSigned(s.accelY.min, 2)}..${fmtSigned(s.accelY.max, 2)}</span>`, diff: (a, b) => fmtSigned(a - b, 2) },
      { label: `Accel Z RMS / Peak (${gU})`, get: (s) => s.accelZ.rms, render: (s) => `${fmt(s.accelZ.rms, 2)}<span class="kpi-sub">pk ${fmtSigned(s.accelZ.min, 2)}..${fmtSigned(s.accelZ.max, 2)}</span>`, diff: (a, b) => fmtSigned(a - b, 2) },
      { label: `Total |G| Peak (${gU})`, get: (s) => s.accelMag.max, render: (s) => `${fmt(s.accelMag.max, 2)}<span class="kpi-sub">avg ${fmt(s.accelMag.mean, 2)}</span>`, diff: (a, b) => fmtSigned(a - b, 2) },

      { group: `Gyroscope (${gyU})` },
      { label: `Gyro X RMS / Peak (${gyU})`, get: (s) => s.gyroX.rms, render: (s) => `${fmt(s.gyroX.rms, 1)}<span class="kpi-sub">pk ${fmt(s.gyroX.absMax, 1)}</span>`, diff: (a, b) => fmtSigned(a - b, 1) },
      { label: `Gyro Y RMS / Peak (${gyU})`, get: (s) => s.gyroY.rms, render: (s) => `${fmt(s.gyroY.rms, 1)}<span class="kpi-sub">pk ${fmt(s.gyroY.absMax, 1)}</span>`, diff: (a, b) => fmtSigned(a - b, 1) },
      { label: `Gyro Z RMS / Peak (${gyU})`, get: (s) => s.gyroZ.rms, render: (s) => `${fmt(s.gyroZ.rms, 1)}<span class="kpi-sub">pk ${fmt(s.gyroZ.absMax, 1)}</span>`, diff: (a, b) => fmtSigned(a - b, 1) },

      { group: `Attitude (${dU})` },
      { label: `Pitch Range (${dU})`, get: (s) => s.pitch.absMax, render: (s) => `${fmt(s.pitch.absMax, 1)} pk<span class="kpi-sub">${fmtSigned(s.pitch.min, 1)}..${fmtSigned(s.pitch.max, 1)}</span>`, diff: (a, b) => fmtSigned(a - b, 1) },
      { label: `Roll Range (${dU})`, get: (s) => s.roll.absMax, render: (s) => `${fmt(s.roll.absMax, 1)} pk<span class="kpi-sub">${fmtSigned(s.roll.min, 1)}..${fmtSigned(s.roll.max, 1)}</span>`, diff: (a, b) => fmtSigned(a - b, 1) },
      { label: `Yaw Range (${dU})`, get: (s) => s.yaw.absMax, render: (s) => `${fmt(s.yaw.absMax, 1)} pk<span class="kpi-sub">${fmtSigned(s.yaw.min, 1)}..${fmtSigned(s.yaw.max, 1)}</span>`, diff: (a, b) => fmtSigned(a - b, 1) },
    ];

    const headCols = statsPerFlight.map((s) => `
      <th class="num">
        <span class="pilot-col-head">
          <span class="swatch-dot" style="background:${getFlightColor(s.flight.id)}"></span>
          <span>${escapeHtml(getFlightDisplayLabel(s.flight))}</span>
        </span>
      </th>
    `).join('') + (showDelta ? `<th class="num">Diff (1 − 2)</th>` : '');

    const totalCols = statsPerFlight.length + 1 + (showDelta ? 1 : 0);
    const bodyHtml = metricRows.map((m) => {
      if (m.group) return `<tr class="group-row"><td colspan="${totalCols}">${escapeHtml(m.group)}</td></tr>`;
      const cells = statsPerFlight.map((s) => `<td class="num">${m.render(s)}</td>`).join('');
      let deltaCell = '';
      if (showDelta) {
        const a = m.get(statsPerFlight[0]);
        const b = m.get(statsPerFlight[1]);
        deltaCell = `<td class="num delta-col">${(a !== null && b !== null && Number.isFinite(a) && Number.isFinite(b)) ? m.diff(a, b) : '—'}</td>`;
      }
      return `<tr><td>${escapeHtml(m.label)}</td>${cells}${deltaCell}</tr>`;
    }).join('');

    table.innerHTML = `<thead><tr><th>Metric</th>${headCols}</tr></thead><tbody>${bodyHtml}</tbody>`;
  }

  // ── Chart.js Custom Plugins ────────────────────────────────────────────────
  const stationaryBandPlugin = {
    id: 'stationaryBand',
    beforeDatasetsDraw(chart, args, opts) {
      if (!opts || !opts.enabled) return;
      const { ctx, chartArea, scales } = chart;
      if (!chartArea || !scales.y) return;
      const { left, right, top, bottom } = chartArea;

      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top, right - left, bottom - top);
      ctx.clip();

      if (opts.bandLow !== null && opts.bandHigh !== null && Number.isFinite(opts.bandLow) && Number.isFinite(opts.bandHigh)) {
        const yTop = scales.y.getPixelForValue(opts.bandHigh);
        const yBot = scales.y.getPixelForValue(opts.bandLow);
        ctx.fillStyle = 'rgba(100, 116, 139, 0.11)';
        ctx.fillRect(left, Math.min(yTop, yBot), right - left, Math.abs(yBot - yTop));
      }

      if (opts.refLine !== null && Number.isFinite(opts.refLine)) {
        const yRef = scales.y.getPixelForValue(opts.refLine);
        if (yRef >= top && yRef <= bottom) {
          ctx.strokeStyle = 'rgba(100, 116, 139, 0.5)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(left, yRef);
          ctx.lineTo(right, yRef);
          ctx.stroke();
        }
      }

      ctx.restore();
    },
  };

  const crosshairPlugin = {
    id: 'crosshairGuide',
    afterDatasetsDraw(chart) {
      const active = chart.tooltip?.getActiveElements?.();
      if (!active || !active.length) return;
      const { ctx, chartArea } = chart;
      const x = active[0].element.x;
      if (x < chartArea.left || x > chartArea.right) return;
      ctx.save();
      ctx.strokeStyle = 'rgba(26, 115, 232, 0.35)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x, chartArea.top);
      ctx.lineTo(x, chartArea.bottom);
      ctx.stroke();
      ctx.restore();
    },
  };

  Chart.register(stationaryBandPlugin, crosshairPlugin);

  // ── Rendering: Synchronized Multi-Pilot Charts ─────────────────────────────
  function getXValue(r) {
    if (state.alignMode === 'nm') return r.secNm;
    if (state.alignMode === 'time') return r.secSec;
    return r.secPct;
  }

  function formatXAxisTick(val) {
    if (state.alignMode === 'nm') return `${Number(val).toFixed(1)}`;
    if (state.alignMode === 'time') return fmtDuration(val);
    return `${Math.round(val)}%`;
  }

  function getXAxisTitle() {
    if (state.alignMode === 'nm') return 'Distance from section start (nm)';
    if (state.alignMode === 'time') return 'Elapsed time in section (mm:ss)';
    return 'Progress through section (%)';
  }

  function renderChartCard(canvasId, slices, opts) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;

    const isAdj = state.valueMode === 'adjusted';
    const datasets = slices.map(({ flight, slice }) => {
      const color = getFlightColor(flight.id);
      const pts = slice.rows.map((r) => {
        const y = opts.isImu
          ? (isAdj ? r[`${opts.field}_adj`] : r[opts.field])
          : r[opts.field];
        return {
          x: getXValue(r),
          y: y !== null && y !== undefined && Number.isFinite(y) ? y : null,
          meta: r,
        };
      }).filter((p) => p.y !== null);

      const processed = applyMovingAverage(pts, 3);
      return {
        label: getFlightDisplayLabel(flight),
        data: processed,
        borderColor: color,
        backgroundColor: color,
        borderWidth: 2,
        pointRadius: state.showPoints ? (processed.length > 60 ? 1.8 : 2.8) : 0,
        pointHoverRadius: 5,
        tension: 0.18,
        spanGaps: true,
        fill: false,
      };
    });

    // Compute stationary noise band ±1σ
    let bandLow = null;
    let bandHigh = null;
    let refLine = opts.zeroLine ? 0 : null;

    if (opts.isImu && slices.length > 0) {
      if (isAdj) {
        refLine = 0;
        if (state.showNoiseBand) {
          const stds = slices.map((s) => getBaselineStd(s.slice.baseline, opts.field)).filter((v) => v > 0);
          if (stds.length) {
            const avgStd = stds.reduce((a, b) => a + b, 0) / stds.length;
            bandLow = -avgStd;
            bandHigh = avgStd;
          }
        }
      } else {
        const base0 = slices[0].slice.baseline;
        const center = getBaselineOffset(base0, opts.field);
        const std = getBaselineStd(base0, opts.field);
        refLine = center;
        if (state.showNoiseBand && std > 0) {
          bandLow = center - std;
          bandHigh = center + std;
        }
      }
    }

    const xMax = state.alignMode === 'pct' ? 100 : undefined;

    if (charts[canvasId]) {
      const ch = charts[canvasId];
      ch.data.datasets = datasets;
      ch.options.scales.x.max = xMax;
      ch.options.scales.x.title.text = getXAxisTitle();
      ch.options.plugins.stationaryBand = { enabled: true, bandLow, bandHigh, refLine };
      ch.options.plugins.tooltip.callbacks.label = (ctx) => {
        const p = ctx.raw;
        const r = p.meta;
        const valTxt = opts.digits !== undefined ? p.y.toFixed(opts.digits) : fmt(p.y, 1);
        const wp = r?.wpLabel ? ` · ${r.wpLabel}` : '';
        return `${ctx.dataset.label}: ${valTxt} ${opts.unit}${wp}`;
      };
      ch.update('none');
      return;
    }

    charts[canvasId] = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: { datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: {
          mode: 'nearest',
          axis: 'x',
          intersect: false,
        },
        plugins: {
          legend: {
            display: slices.length > 1,
            position: 'top',
            align: 'end',
            labels: {
              boxWidth: 10,
              boxHeight: 10,
              usePointStyle: true,
              pointStyle: 'circle',
              font: { size: 11, family: 'Inter, sans-serif' },
              padding: 8,
            },
          },
          tooltip: {
            backgroundColor: 'rgba(23, 32, 42, 0.94)',
            padding: 9,
            titleFont: { size: 11, family: 'JetBrains Mono, monospace' },
            bodyFont: { size: 11.5, family: 'Inter, sans-serif' },
            callbacks: {
              title(items) {
                if (!items.length) return '';
                const rawX = items[0].parsed.x;
                if (state.alignMode === 'nm') return `Section +${rawX.toFixed(2)} nm`;
                if (state.alignMode === 'time') return `Section +${fmtDuration(rawX)}`;
                return `${rawX.toFixed(0)}% of section`;
              },
              label(ctx) {
                const p = ctx.raw;
                const r = p.meta;
                const valTxt = opts.digits !== undefined ? p.y.toFixed(opts.digits) : fmt(p.y, 1);
                const wp = r?.wpLabel ? ` · ${r.wpLabel}` : '';
                return `${ctx.dataset.label}: ${valTxt} ${opts.unit}${wp}`;
              },
            },
          },
          stationaryBand: { enabled: true, bandLow, bandHigh, refLine },
        },
        scales: {
          x: {
            type: 'linear',
            min: 0,
            max: xMax,
            title: {
              display: true,
              text: getXAxisTitle(),
              font: { size: 10.5, family: 'Inter, sans-serif' },
              color: '#6b7a8d',
            },
            ticks: {
              callback: formatXAxisTick,
              maxTicksLimit: 7,
              font: { size: 10, family: 'JetBrains Mono, monospace' },
              color: '#6b7a8d',
            },
            grid: { color: 'rgba(148, 163, 184, 0.16)' },
          },
          y: {
            ticks: {
              font: { size: 10, family: 'JetBrains Mono, monospace' },
              color: '#6b7a8d',
            },
            grid: { color: 'rgba(148, 163, 184, 0.18)' },
          },
        },
      },
    });
  }

  function renderAllCharts(slices) {
    const isAdj = state.valueMode === 'adjusted';
    const gU = isAdj ? 'Δg' : 'g';
    const gyU = isAdj ? 'Δ°/s' : '°/s';
    const dU = isAdj ? 'Δ°' : '°';

    renderChartCard('chartAlt', slices, { field: 'alt', unit: 'ft', digits: 0, isImu: false });
    renderChartCard('chartSpeed', slices, { field: 'speed', unit: 'kt', digits: 0, isImu: false });
    renderChartCard('chartRoc', slices, { field: 'roc', unit: 'ft/min', digits: 0, isImu: false, zeroLine: true });

    renderChartCard('chartAccelX', slices, { field: 'accelX', unit: gU, digits: 2, isImu: true });
    renderChartCard('chartAccelY', slices, { field: 'accelY', unit: gU, digits: 2, isImu: true });
    renderChartCard('chartAccelZ', slices, { field: 'accelZ', unit: gU, digits: 2, isImu: true });
    renderChartCard('chartAccelMag', slices, { field: 'accelMag', unit: gU, digits: 2, isImu: true });

    renderChartCard('chartGyroX', slices, { field: 'gyroX', unit: gyU, digits: 1, isImu: true });
    renderChartCard('chartGyroY', slices, { field: 'gyroY', unit: gyU, digits: 1, isImu: true });
    renderChartCard('chartGyroZ', slices, { field: 'gyroZ', unit: gyU, digits: 1, isImu: true });

    renderChartCard('chartPitch', slices, { field: 'pitch', unit: dU, digits: 1, isImu: true });
    renderChartCard('chartRoll', slices, { field: 'roll', unit: dU, digits: 1, isImu: true });
    renderChartCard('chartYaw', slices, { field: 'yaw', unit: dU, digits: 1, isImu: true });
  }

  // ── Rendering: Interactive Route Map + Canvas Fallback ─────────────────────
  function ensureLeafletMap() {
    if (typeof window.L === 'undefined') return null;
    if (!leafletMap) {
      leafletMap = L.map('leafletMap', { zoomControl: true, attributionControl: true }).setView([27.78, 86.75], 11);
      mapOverlayGroup = L.layerGroup().addTo(leafletMap);
      applyLeafletTileLayer();
    }
    return leafletMap;
  }

  function applyLeafletTileLayer() {
    if (!leafletMap || currentTileLayerKey === state.mapLayer) return;
    if (tileLayer) {
      leafletMap.removeLayer(tileLayer);
      tileLayer = null;
    }
    currentTileLayerKey = state.mapLayer;
    if (state.mapLayer === 'topo') {
      tileLayer = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
        maxZoom: 16,
        attribution: '&copy; OpenTopoMap',
      }).addTo(leafletMap);
    } else if (state.mapLayer === 'osm') {
      tileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 18,
        attribution: '&copy; OpenStreetMap',
      }).addTo(leafletMap);
    }
  }

  function renderMap(slices) {
    const mapDiv = document.getElementById('leafletMap');
    const canvas = document.getElementById('fallbackTrackCanvas');
    const useCanvas = state.mapLayer === 'svg' || typeof window.L === 'undefined';

    if (useCanvas) {
      mapDiv.hidden = true;
      canvas.hidden = false;
      renderCanvasTrackPlot(canvas, slices);
      return;
    }

    mapDiv.hidden = false;
    canvas.hidden = true;
    const map = ensureLeafletMap();
    if (!map) return;
    applyLeafletTileLayer();
    mapOverlayGroup.clearLayers();

    const boundsPts = [];
    for (const { flight, slice } of slices) {
      const color = getFlightColor(flight.id);
      const fullCoords = flight.rows.filter((r) => r.lat !== null && r.lng !== null).map((r) => [r.lat, r.lng]);
      const secCoords = slice.rows.filter((r) => r.lat !== null && r.lng !== null).map((r) => [r.lat, r.lng]);

      if (fullCoords.length >= 2) {
        L.polyline(fullCoords, { color, weight: 2.5, opacity: 0.25, dashArray: '5 5' }).addTo(mapOverlayGroup);
      }
      if (secCoords.length >= 2) {
        L.polyline(secCoords, { color, weight: 4.5, opacity: 0.92 }).addTo(mapOverlayGroup);
        secCoords.forEach((pt) => boundsPts.push(pt));

        // Start & End markers
        const sRow = slice.rows.find((r) => r.lat !== null && r.lng !== null);
        const eRow = [...slice.rows].reverse().find((r) => r.lat !== null && r.lng !== null);
        if (sRow) {
          L.circleMarker([sRow.lat, sRow.lng], { radius: 6, color: '#fff', weight: 2, fillColor: '#137333', fillOpacity: 1 })
            .bindTooltip(`<div class="map-tooltip"><strong>START: ${escapeHtml(sRow.wpLabel)}</strong><br/>${escapeHtml(getFlightDisplayLabel(flight))}<br/>Alt ${fmt(sRow.alt, 0)} ft · ${fmt(sRow.speed, 0)} kt</div>`)
            .addTo(mapOverlayGroup);
        }
        if (eRow) {
          L.circleMarker([eRow.lat, eRow.lng], { radius: 6, color: '#fff', weight: 2, fillColor: '#c5221f', fillOpacity: 1 })
            .bindTooltip(`<div class="map-tooltip"><strong>END: ${escapeHtml(eRow.wpLabel)}</strong><br/>${escapeHtml(getFlightDisplayLabel(flight))}<br/>Alt ${fmt(eRow.alt, 0)} ft · ${fmt(eRow.speed, 0)} kt</div>`)
            .addTo(mapOverlayGroup);
        }

        // Hoverable sample points
        for (const r of slice.rows) {
          if (r.lat === null || r.lng === null) continue;
          L.circleMarker([r.lat, r.lng], { radius: 3, color, weight: 1, fillColor: '#fff', fillOpacity: 0.85, opacity: 0.65 })
            .bindTooltip(`<div class="map-tooltip"><strong>${escapeHtml(getFlightDisplayLabel(flight))}</strong><br/>${escapeHtml(fmtTimeShort(r.ts, r.timeStr))} · ${escapeHtml(r.wpLabel)}<br/>Alt ${fmt(r.alt, 0)} ft · ${fmt(r.speed, 0)} kt · ROC ${fmtSigned(r.roc, 0)}</div>`)
            .addTo(mapOverlayGroup);
        }
      }
    }

    setTimeout(() => {
      map.invalidateSize();
      if (boundsPts.length >= 2) {
        map.fitBounds(L.latLngBounds(boundsPts), { padding: [28, 28], maxZoom: 14 });
      }
    }, 30);
  }

  function renderCanvasTrackPlot(canvas, slices) {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(200, Math.floor(rect.width * dpr));
    canvas.height = Math.max(200, Math.floor(rect.height * dpr));
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = rect.width;
    const H = rect.height;

    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, W, H);

    // Subtle grid
    ctx.strokeStyle = '#e5eaf0';
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 48) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y <= H; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

    const allPts = slices.flatMap((s) => s.flight.rows.filter((r) => r.lat !== null && r.lng !== null));
    if (allPts.length < 2) {
      ctx.fillStyle = '#64748b';
      ctx.font = '13px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('No GPS coordinates available in selected flights.', W / 2, H / 2);
      return;
    }

    const lats = allPts.map((p) => p.lat);
    const lngs = allPts.map((p) => p.lng);
    const minLat = Math.min(...lats), maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
    const pad = 34;
    const meanLatRad = ((minLat + maxLat) / 2) * (Math.PI / 180);
    const cosLat = Math.cos(meanLatRad);
    const dLng = Math.max(0.001, (maxLng - minLng) * cosLat);
    const dLat = Math.max(0.001, maxLat - minLat);
    const scale = Math.min((W - pad * 2) / dLng, (H - pad * 2) / dLat);
    const offX = (W - dLng * scale) / 2;
    const offY = (H - dLat * scale) / 2;

    const proj = (lat, lng) => [
      offX + (lng - minLng) * cosLat * scale,
      H - offY - (lat - minLat) * scale,
    ];

    for (const { flight, slice } of slices) {
      const color = getFlightColor(flight.id);
      const fullPts = flight.rows.filter((r) => r.lat !== null && r.lng !== null);
      if (fullPts.length >= 2) {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.25;
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        fullPts.forEach((p, i) => {
          const [x, y] = proj(p.lat, p.lng);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.restore();
      }

      const secPts = slice.rows.filter((r) => r.lat !== null && r.lng !== null);
      if (secPts.length >= 2) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 3.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        secPts.forEach((p, i) => {
          const [x, y] = proj(p.lat, p.lng);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.stroke();

        const [sx, sy] = proj(secPts[0].lat, secPts[0].lng);
        const [ex, ey] = proj(secPts[secPts.length - 1].lat, secPts[secPts.length - 1].lng);
        ctx.fillStyle = '#137333';
        ctx.beginPath(); ctx.arc(sx, sy, 5.5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#c5221f';
        ctx.beginPath(); ctx.arc(ex, ey, 5.5, 0, Math.PI * 2); ctx.fill();
      }
    }

    // North arrow & start/end labels from first flight
    const firstSec = slices[0]?.slice?.rows?.filter((r) => r.lat !== null && r.lng !== null);
    if (firstSec?.length >= 2) {
      ctx.fillStyle = '#17202a';
      ctx.font = '600 11px Inter, sans-serif';
      const [sx, sy] = proj(firstSec[0].lat, firstSec[0].lng);
      const [ex, ey] = proj(firstSec[firstSec.length - 1].lat, firstSec[firstSec.length - 1].lng);
      ctx.fillText(`A: ${firstSec[0].wpLabel}`, Math.min(W - 140, Math.max(8, sx + 8)), Math.max(14, sy - 6));
      ctx.fillText(`B: ${firstSec[firstSec.length - 1].wpLabel}`, Math.min(W - 140, Math.max(8, ex + 8)), Math.max(14, ey - 6));
    }
    ctx.fillStyle = '#546273';
    ctx.font = '600 11px JetBrains Mono, monospace';
    ctx.fillText('N ↑ (local ground track)', 10, 18);
  }

  // ── Rendering: Raw / Adjusted Section Table ────────────────────────────────
  function renderRawSectionTable(slices) {
    const query = state.rawSearch.trim().toLowerCase();
    const isAdj = state.valueMode === 'adjusted';
    const anyImu = slices.some((s) => s.slice.rows.some((r) => r.hasImu));
    const allRows = [];

    for (const { flight, slice } of slices) {
      const label = getFlightDisplayLabel(flight);
      const color = getFlightColor(flight.id);
      for (const r of slice.rows) {
        if (state.rawCellOnly && anyImu && !r.hasImu) continue;
        if (query) {
          const hay = `${label} ${r.position} ${r.event} ${r.method} ${r.timeStr}`.toLowerCase();
          if (!hay.includes(query)) continue;
        }
        allRows.push({ label, color, r });
      }
    }

    document.getElementById('rawRowCount').textContent = `${allRows.length} row${allRows.length === 1 ? '' : 's'}`;
    const table = document.getElementById('rawSectionTable');
    if (allRows.length === 0) {
      table.innerHTML = `<tr><td class="muted">No telemetry rows match the current filter.</td></tr>`;
      return;
    }

    const v = (r, k, d) => fmtSigned(isAdj ? r[`${k}_adj`] : r[k], d);
    const pillClass = (ev) => {
      const l = ev.toLowerCase();
      if (l.includes('take off') || l.includes('takeoff')) return 'takeoff';
      if (l.includes('approach')) return 'approach';
      if (l.includes('stopped') || l.includes('slowing')) return 'stopped';
      return '';
    };

    const gU = isAdj ? 'Δg' : 'g';
    const gyU = isAdj ? 'Δ°/s' : '°/s';
    const dU = isAdj ? 'Δ°' : '°';

    table.innerHTML = `
      <thead>
        <tr>
          <th>Pilot / Leg</th>
          <th>Time</th>
          <th>Event</th>
          <th>Position</th>
          <th class="num">%</th>
          <th class="num">Alt (ft)</th>
          <th class="num">Spd (kt)</th>
          <th class="num">ROC</th>
          <th class="num">AX (${gU})</th>
          <th class="num">AY (${gU})</th>
          <th class="num">AZ (${gU})</th>
          <th class="num">GX (${gyU})</th>
          <th class="num">GY (${gyU})</th>
          <th class="num">GZ (${gyU})</th>
          <th class="num">Pitch (${dU})</th>
          <th class="num">Roll (${dU})</th>
          <th class="num">Yaw (${dU})</th>
        </tr>
      </thead>
      <tbody>
        ${allRows.map(({ label, color, r }) => `
          <tr>
            <td class="text-col"><span class="pilot-col-head"><span class="swatch-dot" style="background:${color}"></span>${escapeHtml(label)}</span></td>
            <td>${escapeHtml(fmtTimeShort(r.ts, r.timeStr))}</td>
            <td class="text-col"><span class="event-pill ${pillClass(r.event)}">${escapeHtml(r.event)}</span></td>
            <td class="text-col">${escapeHtml(r.position)}</td>
            <td class="num">${r.secPct.toFixed(0)}%</td>
            <td class="num">${fmt(r.alt, 0)}</td>
            <td class="num">${fmt(r.speed, 0)}</td>
            <td class="num">${fmtSigned(r.roc, 0)}</td>
            <td class="num">${v(r, 'accelX', 2)}</td>
            <td class="num">${v(r, 'accelY', 2)}</td>
            <td class="num">${v(r, 'accelZ', 2)}</td>
            <td class="num">${v(r, 'gyroX', 1)}</td>
            <td class="num">${v(r, 'gyroY', 1)}</td>
            <td class="num">${v(r, 'gyroZ', 1)}</td>
            <td class="num">${v(r, 'pitch', 1)}</td>
            <td class="num">${v(r, 'roll', 1)}</td>
            <td class="num">${v(r, 'yaw', 1)}</td>
          </tr>
        `).join('')}
      </tbody>
    `;
  }

  // ── Full Re-render Pipeline ────────────────────────────────────────────────
  function renderAll() {
    renderRoster();
    renderSectorControls();
    renderSectionPicker();
    renderBaselineSection();

    const flights = getSelectedFlights();
    const slices = flights.map((flight) => ({ flight, slice: sliceFlightRows(flight) }));
    renderKpiTable(slices);
    renderAllCharts(slices);
    renderMap(slices);
    renderRawSectionTable(slices);
  }

  function applyChartTabVisibility() {
    document.querySelectorAll('.chart-group').forEach((sec) => {
      const grp = sec.dataset.group;
      sec.hidden = state.chartTab !== 'all' && state.chartTab !== grp;
    });
    // Trigger resize so visible Chart.js instances crisp up
    Object.values(charts).forEach((ch) => ch.resize());
  }

  // ── Export Aligned Section CSV ─────────────────────────────────────────────
  function exportSectionCsv() {
    const flights = getSelectedFlights();
    if (!flights.length) {
      showToast('Select at least one flight to export.');
      return;
    }
    const isAdj = state.valueMode === 'adjusted';
    const suffix = isAdj ? '_delta_from_stationary' : '_raw';
    const header = [
      'Pilot', 'Aircraft', 'Sector', 'Leg', 'Time', 'Event', 'Position',
      'SectionPct', 'SectionNm', 'SectionSec', 'GPSAlt_ft', 'Speed_kt', 'ROC_fpm',
      'AccelX', 'AccelY', 'AccelZ', 'AccelMag', 'GyroX', 'GyroY', 'GyroZ', 'Pitch', 'Roll', 'Yaw',
      'Mode', 'BaselineStat', 'BaselineScope',
    ];
    const csvCell = (v) => {
      const s = String(v ?? '');
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [header.join(',')];
    for (const f of flights) {
      const ds = getDatasetById(f.datasetId);
      const slice = sliceFlightRows(f);
      for (const r of slice.rows) {
        const g = (k) => {
          const val = isAdj ? r[`${k}_adj`] : r[k];
          return val !== null && val !== undefined && Number.isFinite(val) ? val.toFixed(3) : '';
        };
        lines.push([
          ds?.pilotName || '', ds?.aircraft || '', f.sectorLabel, f.legNumber, r.timeStr, r.event, r.position,
          r.secPct.toFixed(1), r.secNm.toFixed(2), r.secSec.toFixed(0),
          r.alt ?? '', r.speed ?? '', r.roc ?? '',
          g('accelX'), g('accelY'), g('accelZ'), g('accelMag'),
          g('gyroX'), g('gyroY'), g('gyroZ'),
          g('pitch'), g('roll'), g('yaw'),
          state.valueMode, state.baselineStat, state.baselineScope,
        ].map(csvCell).join(','));
      }
    }

    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pilot_compare_${flights[0].fromLabel.replace(/\W+/g, '_')}_to_${flights[0].toLabel.replace(/\W+/g, '_')}${suffix}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast('Exported section comparison CSV.');
  }

  // ── File Upload & Paste Handling ───────────────────────────────────────────
  function guessPilotNameFromFile(fileName) {
    return fileName
      .replace(/\.csv$/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Uploaded Pilot';
  }

  async function handleFilesChosen(fileList, openModalIfNeeded = false) {
    const errBox = document.getElementById('uploadErrorBox');
    errBox.hidden = true;
    const files = Array.from(fileList || []).filter((f) => f);
    if (!files.length) return;

    if (openModalIfNeeded) openUploadModal('file');

    for (const file of files) {
      try {
        const text = await file.text();
        const id = `upload-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const pilotGuess = guessPilotNameFromFile(file.name);
        const parsed = parseV2TrackDataset({
          id,
          pilotName: pilotGuess,
          aircraft: '',
          source: 'upload',
          fileName: file.name,
          csv: text,
        });
        state.pendingUploads.push(parsed);
      } catch (err) {
        errBox.textContent = `${file.name}: ${err.message}`;
        errBox.hidden = false;
      }
    }
    renderPendingUploads();
  }

  function renderPendingUploads() {
    const list = document.getElementById('pendingFilesList');
    if (state.pendingUploads.length === 0) {
      list.innerHTML = '';
      return;
    }

    list.innerHTML = state.pendingUploads.map((ds, i) => `
      <div class="pending-item">
        <div class="pending-item-meta">
          <strong>${escapeHtml(ds.fileName)}</strong>
          <span>${ds.rows.length} rows · ${ds.flights.length} leg${ds.flights.length === 1 ? '' : 's'} · ${ds.stationaryCount} stationary pts</span>
        </div>
        <div class="field">
          <label>Pilot Name</label>
          <input type="text" data-pending-pilot="${i}" value="${escapeHtml(ds.pilotName)}" />
        </div>
        <div class="field">
          <label>Aircraft / Reg (optional)</label>
          <input type="text" data-pending-ac="${i}" value="${escapeHtml(ds.aircraft)}" placeholder="e.g. 9N-AMT" />
        </div>
        <button type="button" class="btn btn-primary btn-sm" data-pending-add="${i}">Add</button>
      </div>
    `).join('') + (state.pendingUploads.length > 1
      ? `<div class="modal-foot-inline"><button type="button" class="btn btn-primary" id="addAllPendingBtn">Add All (${state.pendingUploads.length})</button></div>`
      : '');

    list.querySelectorAll('[data-pending-add]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const i = Number(btn.dataset.pendingAdd);
        const ds = state.pendingUploads[i];
        const pIn = list.querySelector(`[data-pending-pilot="${i}"]`);
        const aIn = list.querySelector(`[data-pending-ac="${i}"]`);
        ds.pilotName = pIn?.value.trim() || ds.pilotName;
        ds.aircraft = aIn?.value.trim() || '';
        state.pendingUploads.splice(i, 1);
        await commitNewDatasets([ds]);
        renderPendingUploads();
        if (state.pendingUploads.length === 0) closeUploadModal();
      });
    });

    const addAllBtn = document.getElementById('addAllPendingBtn');
    if (addAllBtn) {
      addAllBtn.addEventListener('click', async () => {
        const toAdd = state.pendingUploads.map((ds, i) => {
          const pIn = list.querySelector(`[data-pending-pilot="${i}"]`);
          const aIn = list.querySelector(`[data-pending-ac="${i}"]`);
          ds.pilotName = pIn?.value.trim() || ds.pilotName;
          ds.aircraft = aIn?.value.trim() || '';
          return ds;
        });
        state.pendingUploads = [];
        await commitNewDatasets(toAdd);
        renderPendingUploads();
        closeUploadModal();
      });
    }
  }

  async function commitNewDatasets(newList) {
    for (const ds of newList) {
      state.datasets.push(ds);
      await saveDatasetToDb(ds);
    }
    rebuildFlightsIndex();

    // Auto-check matching flights from newly added dataset(s) on current sector
    for (const ds of newList) {
      const matching = ds.flights.filter((f) => f.sectorKey === state.sectorKey);
      if (matching.length > 0) {
        for (const f of matching) {
          if (!state.selectedFlightIds.includes(f.id)) state.selectedFlightIds.push(f.id);
        }
      } else if (state.datasets.length === newList.length) {
        autoSelectBestSector();
      }
    }

    renderAll();
    showToast(`Added ${newList.length} pilot tracker CSV${newList.length > 1 ? 's' : ''}.`);
  }

  function openUploadModal(tab = 'file') {
    document.getElementById('uploadModal').hidden = false;
    document.getElementById('uploadErrorBox').hidden = true;
    switchModalTab(tab);
  }

  function closeUploadModal() {
    document.getElementById('uploadModal').hidden = true;
  }

  function switchModalTab(tab) {
    document.querySelectorAll('.modal-tab').forEach((b) => b.classList.toggle('active', b.dataset.mtab === tab));
    document.getElementById('mtabFilePane').hidden = tab !== 'file';
    document.getElementById('mtabPastePane').hidden = tab !== 'paste';
  }

  function openRenameModal(dsId) {
    const ds = getDatasetById(dsId);
    if (!ds) return;
    state.renameTargetId = dsId;
    document.getElementById('renamePilotInput').value = ds.pilotName;
    document.getElementById('renameAircraftInput').value = ds.aircraft || '';
    document.getElementById('renameModal').hidden = false;
    document.getElementById('renamePilotInput').focus();
  }

  function closeRenameModal() {
    document.getElementById('renameModal').hidden = true;
    state.renameTargetId = null;
  }

  // ── Event Binding ──────────────────────────────────────────────────────────
  function bindEvents() {
    // Upload modal controls
    document.getElementById('openUploadBtn').addEventListener('click', () => openUploadModal('file'));
    document.getElementById('closeUploadModalBtn').addEventListener('click', closeUploadModal);
    document.getElementById('uploadModal').addEventListener('click', (e) => {
      if (e.target.id === 'uploadModal') closeUploadModal();
    });
    document.querySelectorAll('.modal-tab').forEach((b) => {
      b.addEventListener('click', () => switchModalTab(b.dataset.mtab));
    });

    document.getElementById('toggleDropzoneBtn').addEventListener('click', () => {
      const dz = document.getElementById('inlineDropzone');
      dz.hidden = !dz.hidden;
    });
    document.getElementById('browseCsvBtn').addEventListener('click', () => document.getElementById('csvFileInput').click());
    document.getElementById('openPasteModalBtn').addEventListener('click', () => openUploadModal('paste'));
    document.getElementById('csvFileInput').addEventListener('change', (e) => {
      handleFilesChosen(e.target.files, true);
      e.target.value = '';
    });

    document.getElementById('modalBrowseBtn').addEventListener('click', () => document.getElementById('modalFileInput').click());
    document.getElementById('modalFileInput').addEventListener('change', (e) => {
      handleFilesChosen(e.target.files, false);
      e.target.value = '';
    });

    // Drag & drop support
    for (const id of ['inlineDropzone', 'modalDropArea']) {
      const zone = document.getElementById(id);
      ['dragenter', 'dragover'].forEach((evt) => {
        zone.addEventListener(evt, (e) => { e.preventDefault(); zone.classList.add('dragover'); });
      });
      ['dragleave', 'drop'].forEach((evt) => {
        zone.addEventListener(evt, (e) => { e.preventDefault(); zone.classList.remove('dragover'); });
      });
      zone.addEventListener('drop', (e) => {
        handleFilesChosen(e.dataTransfer.files, id === 'inlineDropzone');
      });
    }

    // Paste CSV import
    document.getElementById('importPasteBtn').addEventListener('click', async () => {
      const errBox = document.getElementById('uploadErrorBox');
      errBox.hidden = true;
      const csvText = document.getElementById('pasteCsvTextarea').value.trim();
      const pilotName = document.getElementById('pastePilotName').value.trim() || `Pilot ${state.datasets.length + 1}`;
      const aircraft = document.getElementById('pasteAircraft').value.trim();
      if (!csvText) {
        errBox.textContent = 'Please paste V2Track CSV text first.';
        errBox.hidden = false;
        return;
      }
      try {
        const ds = parseV2TrackDataset({
          id: `paste-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          pilotName,
          aircraft,
          source: 'upload',
          fileName: `${pilotName.replace(/\W+/g, '_')}.csv`,
          csv: csvText,
        });
        document.getElementById('pasteCsvTextarea').value = '';
        document.getElementById('pastePilotName').value = '';
        document.getElementById('pasteAircraft').value = '';
        await commitNewDatasets([ds]);
        closeUploadModal();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.hidden = false;
      }
    });

    // Export CSV
    document.getElementById('exportCsvBtn').addEventListener('click', exportSectionCsv);

    // Live V2Track API controls
    document.getElementById('syncLiveBtn').addEventListener('click', () => loadLiveApiData({ force: true }));
    document.getElementById('loadApiBtn').addEventListener('click', () => {
      state.apiStartDate = document.getElementById('apiStartDate').value;
      state.apiEndDate = document.getElementById('apiEndDate').value;
      state.apiAircraft = document.getElementById('apiAircraftFilter').value;
      state.apiPilot = document.getElementById('apiPilotFilter').value;
      loadLiveApiData({ force: false });
    });
    document.getElementById('apiAircraftFilter').addEventListener('change', (e) => {
      state.apiAircraft = e.target.value;
      loadLiveApiData({ force: false });
    });
    document.getElementById('apiPilotFilter').addEventListener('change', (e) => {
      state.apiPilot = e.target.value;
      loadLiveApiData({ force: false });
    });
    document.querySelectorAll('.chip[data-daterange]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.daterange;
        const today = getNptTodayStr();
        if (key === 'today') { state.apiStartDate = today; state.apiEndDate = today; }
        else if (key === 'yesterday') { const y = shiftDateStr(today, -1); state.apiStartDate = y; state.apiEndDate = y; }
        else if (key === '3d') { state.apiStartDate = shiftDateStr(today, -2); state.apiEndDate = today; }
        else if (key === '7d') { state.apiStartDate = shiftDateStr(today, -6); state.apiEndDate = today; }
        else if (key === '14d') { state.apiStartDate = shiftDateStr(today, -13); state.apiEndDate = today; }
        document.getElementById('apiStartDate').value = state.apiStartDate;
        document.getElementById('apiEndDate').value = state.apiEndDate;
        loadLiveApiData({ force: false });
      });
    });

    document.getElementById('applyDevKeyBtn').addEventListener('click', () => {
      const k = document.getElementById('devKeyInput').value.trim();
      state.devKey = k;
      try {
        if (k) sessionStorage.setItem('pilot_dev_key', k);
        else sessionStorage.removeItem('pilot_dev_key');
      } catch { /* ignore */ }
      loadLiveApiData({ force: false });
    });

    document.getElementById('inspectApiBtn').addEventListener('click', openInspectModal);
    document.getElementById('bannerInspectBtn').addEventListener('click', openInspectModal);
    document.getElementById('bannerUploadBtn').addEventListener('click', () => openUploadModal('file'));
    document.getElementById('closeInspectModalBtn').addEventListener('click', () => {
      document.getElementById('inspectModal').hidden = true;
    });
    document.getElementById('inspectModal').addEventListener('click', (e) => {
      if (e.target.id === 'inspectModal') document.getElementById('inspectModal').hidden = true;
    });

    // Roster actions (rename / delete)
    document.getElementById('rosterList').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const { action, id } = btn.dataset;
      if (action === 'rename') {
        openRenameModal(id);
      } else if (action === 'delete') {
        const ds = getDatasetById(id);
        if (!ds) return;
        state.datasets = state.datasets.filter((d) => d.id !== id);
        await deleteDatasetFromDb(id);
        rebuildFlightsIndex();
        if (state.selectedFlightIds.length === 0 && state.allFlights.length > 0) autoSelectBestSector();
        renderAll();
        showToast(`Removed ${ds.pilotName}.`);
      }
    });

    // Rename modal
    document.getElementById('closeRenameModalBtn').addEventListener('click', closeRenameModal);
    document.getElementById('cancelRenameBtn').addEventListener('click', closeRenameModal);
    document.getElementById('saveRenameBtn').addEventListener('click', async () => {
      const ds = getDatasetById(state.renameTargetId);
      if (ds) {
        ds.pilotName = document.getElementById('renamePilotInput').value.trim() || ds.pilotName;
        ds.aircraft = document.getElementById('renameAircraftInput').value.trim();
        await saveDatasetToDb(ds);
        renderAll();
        showToast('Updated pilot details.');
      }
      closeRenameModal();
    });

    // Sector selection & flights
    document.getElementById('sectorSelect').addEventListener('change', (e) => {
      const val = e.target.value;
      if (val === '__ALL__') {
        state.showAllSectors = true;
        document.getElementById('showAllSectorsToggle').checked = true;
      } else {
        state.showAllSectors = false;
        document.getElementById('showAllSectorsToggle').checked = false;
        state.sectorKey = val;
        state.selectedFlightIds = state.allFlights.filter((f) => f.sectorKey === val).slice(0, 8).map((f) => f.id);
        resetSectionWindowToFull();
      }
      renderAll();
    });

    document.getElementById('showAllSectorsToggle').addEventListener('change', (e) => {
      state.showAllSectors = e.target.checked;
      renderSectorControls();
    });

    document.getElementById('flightList').addEventListener('change', (e) => {
      const cb = e.target.closest('input[data-flight-id]');
      if (!cb) return;
      const fid = cb.dataset.flightId;
      if (cb.checked) {
        if (!state.selectedFlightIds.includes(fid)) state.selectedFlightIds.push(fid);
      } else {
        state.selectedFlightIds = state.selectedFlightIds.filter((id) => id !== fid);
      }
      resetSectionWindowToFull();
      renderAll();
    });

    document.getElementById('selectAllFlightsBtn').addEventListener('click', () => {
      const visible = state.showAllSectors
        ? state.allFlights
        : state.allFlights.filter((f) => f.sectorKey === state.sectorKey);
      state.selectedFlightIds = visible.map((f) => f.id);
      resetSectionWindowToFull();
      renderAll();
    });

    document.getElementById('clearFlightsBtn').addEventListener('click', () => {
      state.selectedFlightIds = [];
      resetSectionWindowToFull();
      renderAll();
    });

    // Section-to-section waypoint selectors
    const onWaypointChange = () => {
      const fromSel = document.getElementById('sectionFromSelect');
      const toSel = document.getElementById('sectionToSelect');
      const wps = getCommonWaypoints(getSelectedFlights());
      if (!wps.length) return;
      let fIdx = wps.findIndex((w) => w.key === fromSel.value);
      let tIdx = wps.findIndex((w) => w.key === toSel.value);
      if (fIdx < 0) fIdx = 0;
      if (tIdx < fIdx) tIdx = fIdx;
      state.sliceMode = 'waypoint';
      state.fromWpKey = wps[fIdx].key;
      state.toWpKey = wps[tIdx].key;
      state.rangeStartPct = Math.round(wps[fIdx].pct);
      state.rangeEndPct = Math.round(wps[tIdx].pct);
      state.manualOverrides = {};
      renderAll();
    };
    document.getElementById('sectionFromSelect').addEventListener('change', onWaypointChange);
    document.getElementById('sectionToSelect').addEventListener('change', onWaypointChange);

    // Quick slice presets
    document.querySelectorAll('.chip[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = btn.dataset.preset;
        state.manualOverrides = {};
        state.fromWpKey = '';
        state.toWpKey = '';
        if (p === 'full') { state.sliceMode = 'waypoint'; state.rangeStartPct = 0; state.rangeEndPct = 100; }
        else if (p === 'climb') { state.sliceMode = 'pct'; state.rangeStartPct = 0; state.rangeEndPct = 25; }
        else if (p === 'cruise') { state.sliceMode = 'pct'; state.rangeStartPct = 25; state.rangeEndPct = 75; }
        else if (p === 'approach') { state.sliceMode = 'pct'; state.rangeStartPct = 75; state.rangeEndPct = 100; }
        renderAll();
      });
    });

    // Dual range sliders
    const rangeStart = document.getElementById('rangeStartSlider');
    const rangeEnd = document.getElementById('rangeEndSlider');
    rangeStart.addEventListener('input', () => {
      let v = Number(rangeStart.value);
      if (v > state.rangeEndPct - 2) v = Math.max(0, state.rangeEndPct - 2);
      state.sliceMode = 'pct';
      state.fromWpKey = '';
      state.toWpKey = '';
      state.rangeStartPct = v;
      state.manualOverrides = {};
      renderAll();
    });
    rangeEnd.addEventListener('input', () => {
      let v = Number(rangeEnd.value);
      if (v < state.rangeStartPct + 2) v = Math.min(100, state.rangeStartPct + 2);
      state.sliceMode = 'pct';
      state.fromWpKey = '';
      state.toWpKey = '';
      state.rangeEndPct = v;
      state.manualOverrides = {};
      renderAll();
    });

    // Manual row overrides
    document.getElementById('manualOverrideList').addEventListener('change', (e) => {
      const sId = e.target.dataset.overrideStart;
      const eId = e.target.dataset.overrideEnd;
      const fid = sId || eId;
      if (!fid) return;
      const flight = state.allFlights.find((f) => f.id === fid);
      if (!flight) return;
      const cur = state.manualOverrides[fid] || { startIdx: sliceFlightRows(flight).startIdx, endIdx: sliceFlightRows(flight).endIdx };
      if (sId) {
        cur.startIdx = Number(e.target.value);
        if (cur.endIdx < cur.startIdx) cur.endIdx = cur.startIdx;
      } else {
        cur.endIdx = Number(e.target.value);
        if (cur.startIdx > cur.endIdx) cur.startIdx = cur.endIdx;
      }
      state.manualOverrides[fid] = cur;
      renderAll();
    });

    // Alignment mode
    document.querySelectorAll('#alignModeGroup button').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#alignModeGroup button').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.alignMode = btn.dataset.align;
        renderAll();
      });
    });

    // Baseline controls
    document.querySelectorAll('#valueModeGroup button').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#valueModeGroup button').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.valueMode = btn.dataset.mode;
        renderAll();
      });
    });

    document.getElementById('baselineStatSelect').addEventListener('change', (e) => {
      state.baselineStat = e.target.value;
      renderAll();
    });
    document.getElementById('baselineScopeSelect').addEventListener('change', (e) => {
      state.baselineScope = e.target.value;
      renderAll();
    });
    document.getElementById('showNoiseBandToggle').addEventListener('change', (e) => {
      state.showNoiseBand = e.target.checked;
      renderAll();
    });
    document.getElementById('toggleBaselineTableBtn').addEventListener('click', () => {
      const wrap = document.getElementById('baselineTableWrap');
      wrap.hidden = !wrap.hidden;
    });

    // Map layer toggle
    document.querySelectorAll('#mapLayerGroup button').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#mapLayerGroup button').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.mapLayer = btn.dataset.layer;
        const flights = getSelectedFlights();
        renderMap(flights.map((flight) => ({ flight, slice: sliceFlightRows(flight) })));
      });
    });

    // Chart tabs & display options
    document.querySelectorAll('#chartTabGroup button').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#chartTabGroup button').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.chartTab = btn.dataset.tab;
        applyChartTabVisibility();
      });
    });

    document.getElementById('smoothToggle').addEventListener('change', (e) => {
      state.smooth = e.target.checked;
      renderAll();
    });
    document.getElementById('showPointsToggle').addEventListener('change', (e) => {
      state.showPoints = e.target.checked;
      renderAll();
    });
    document.getElementById('toggleExpandChartsBtn').addEventListener('click', (e) => {
      state.chartsExpanded = !state.chartsExpanded;
      document.body.classList.toggle('charts-expanded', state.chartsExpanded);
      e.target.textContent = state.chartsExpanded ? 'Grid View' : 'Larger Charts';
      setTimeout(() => Object.values(charts).forEach((ch) => ch.resize()), 50);
    });

    // Raw table controls
    document.getElementById('rawSearchInput').addEventListener('input', (e) => {
      state.rawSearch = e.target.value;
      const flights = getSelectedFlights();
      renderRawSectionTable(flights.map((flight) => ({ flight, slice: sliceFlightRows(flight) })));
    });
    document.getElementById('rawCellOnlyToggle').addEventListener('change', (e) => {
      state.rawCellOnly = e.target.checked;
      const flights = getSelectedFlights();
      renderRawSectionTable(flights.map((flight) => ({ flight, slice: sliceFlightRows(flight) })));
    });

    window.addEventListener('resize', () => {
      if (state.mapLayer === 'svg' || typeof window.L === 'undefined') {
        const flights = getSelectedFlights();
        renderCanvasTrackPlot(
          document.getElementById('fallbackTrackCanvas'),
          flights.map((flight) => ({ flight, slice: sliceFlightRows(flight) }))
        );
      }
    });
  }

  // ── Live V2Track API Loader ────────────────────────────────────────────────
  function getNptTodayStr() {
    const npt = new Date(Date.now() + (5 * 60 + 45) * 60 * 1000);
    return `${npt.getUTCFullYear()}-${String(npt.getUTCMonth() + 1).padStart(2, '0')}-${String(npt.getUTCDate()).padStart(2, '0')}`;
  }

  function shiftDateStr(dateStr, deltaDays) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  }

  function getApiHeaders() {
    const h = { Accept: 'application/json' };
    if (state.devKey) h['X-Developer-Key'] = state.devKey;
    return h;
  }

  async function loadLiveApiData({ force = false } = {}) {
    const authBanner = document.getElementById('authBanner');
    const authText = document.getElementById('authBannerText');
    const imuBanner = document.getElementById('imuNoticeBanner');
    const syncBtn = document.getElementById('syncLiveBtn');

    state.apiStatus = 'loading';
    if (syncBtn) syncBtn.disabled = true;
    renderRoster();

    const qs = new URLSearchParams();
    if (state.apiStartDate) qs.set('start', state.apiStartDate);
    if (state.apiEndDate) qs.set('end', state.apiEndDate);
    if (state.apiAircraft && state.apiAircraft !== 'ALL') qs.set('aircraft', state.apiAircraft);
    if (state.apiPilot && state.apiPilot !== 'ALL') qs.set('pilot', state.apiPilot);
    if (force) qs.set('force', '1');

    try {
      const res = await fetch(`/pilot-telemetry?${qs.toString()}`, {
        credentials: 'include',
        headers: getApiHeaders(),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 401 || res.status === 403 || data.authRequired || data.accessDenied) {
        state.apiStatus = 'auth';
        authBanner.hidden = false;
        authText.textContent = data.error || 'Sign in with an approved Fleet account on Fleet Access (or enter a Developer Key) to load live V2Track telemetry.';
        imuBanner.hidden = true;
        renderRoster();
        return;
      }

      if (!res.ok || !data.success) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      authBanner.hidden = true;
      state.apiStatus = 'live';
      state.apiHasImu = Boolean(data.hasImuData);
      state.apiExtraKeys = Array.isArray(data.extraKeysObserved) ? data.extraKeysObserved : [];

      if (data.todayNpt && !state.apiStartDate) {
        state.apiStartDate = shiftDateStr(data.todayNpt, -6);
        state.apiEndDate = data.todayNpt;
      }
      if (data.startDate) document.getElementById('apiStartDate').value = data.startDate;
      if (data.endDate) document.getElementById('apiEndDate').value = data.endDate;

      // Populate live pilot dropdown while keeping current selection
      const pSel = document.getElementById('apiPilotFilter');
      const curP = state.apiPilot || 'ALL';
      pSel.innerHTML = `<option value="ALL">All Pilots</option>` +
        (data.pilots || []).map((p) => `<option value="${escapeHtml(p)}" ${p === curP ? 'selected' : ''}>${escapeHtml(p)}</option>`).join('');

      // Populate aircraft dropdown dynamically
      const acSel = document.getElementById('apiAircraftFilter');
      const acList = Array.from(new Set(['9N-AMT', '9N-AML', '9N-AJJ', ...(data.aircraftList || [])])).sort();
      acSel.innerHTML = `<option value="ALL">All Aircraft</option>` +
        acList.map((a) => `<option value="${escapeHtml(a)}" ${a === state.apiAircraft ? 'selected' : ''}>${escapeHtml(a)}</option>`).join('');

      // Show honest IMU notice when V2Track AFFJSON API omits IMU columns
      const uploadedCsvDatasets = state.datasets.filter((d) => d.source !== 'api');
      const anyUploadedImu = uploadedCsvDatasets.some((d) => d.rows.some((r) => r.hasImu));
      if (!data.hasImuData && !anyUploadedImu && data.totalPoints > 0) {
        imuBanner.hidden = false;
        const rocInfo = data.apiRocCount > 0 ? `${data.apiRocCount} API ROC pts` : `${data.computedRocCount} ROC pts computed from GPS Alt Δ/Δt`;
        const spdInfo = data.spdUnitDetected ? ` · speed unit: ${data.spdUnitDetected}` : '';
        document.getElementById('imuNoticeText').textContent =
          `Live V2Track AFFJSON API returned ${data.totalPoints} positions (Speed, Alt, Track, Events & ${rocInfo}${spdInfo}), but did not include Accel XYZ, Gyro XYZ, or Pitch / Roll / Yaw fields. Click "Inspect API Fields" to verify the raw payload keys, or optionally upload a CSV export to view IMU charts.`;
      } else {
        imuBanner.hidden = true;
      }

      // Replace only API datasets, preserving any user-uploaded CSV overlays
      const apiDatasets = buildDatasetsFromApiRows(data.rows || []);
      state.datasets = [...apiDatasets, ...uploadedCsvDatasets];

      rebuildFlightsIndex();
      autoSelectBestSector();
      renderAll();

      if (force) {
        showToast(`Synced live V2Track API (${data.syncedCount || 0} new · ${data.totalPoints} pts shown).`);
      } else if (data.pollError) {
        showToast(`Showing cached D1 telemetry (poll note: ${data.pollError})`);
      }
    } catch (err) {
      state.apiStatus = 'error';
      authBanner.hidden = false;
      authText.textContent = `Could not reach /pilot-telemetry: ${err.message}`;
      renderRoster();
    } finally {
      if (syncBtn) syncBtn.disabled = false;
    }
  }

  async function openInspectModal() {
    const modal = document.getElementById('inspectModal');
    const body = document.getElementById('inspectModalBody');
    modal.hidden = false;
    body.innerHTML = `<p class="muted">Querying live V2Track API servers (api1/2/3.v2track.com) to inspect exact JSON property keys…</p>`;

    try {
      const qs = new URLSearchParams({
        inspect: '1',
        start: state.apiStartDate || getNptTodayStr(),
        end: state.apiEndDate || getNptTodayStr(),
      });
      const res = await fetch(`/pilot-telemetry?${qs.toString()}`, {
        credentials: 'include',
        headers: getApiHeaders(),
      });
      const data = await res.json();
      if (!res.ok || !data.apiSchema) {
        body.innerHTML = `<div class="error-box">${escapeHtml(data.error || `HTTP ${res.status}`)}</div>`;
        return;
      }

      const serversHtml = data.apiSchema.servers.map((sv) => {
        const keys = sv.propertyKeys.length
          ? `<div class="key-chip-list">${sv.propertyKeys.map((k) => `<span class="key-chip">${escapeHtml(k)}</span>`).join('')}</div>`
          : `<p class="muted small">No features returned in the last 48h window.</p>`;
        const sample = sv.sampleCell || sv.sampleSat;
        return `
          <div style="margin-bottom:16px;">
            <strong>${escapeHtml(sv.host)}</strong>
            <span class="muted small"> · ${sv.featureCount} features${sv.error ? ` · Error: ${escapeHtml(sv.error)}` : ''}</span>
            ${keys}
            ${sample ? `<pre class="schema-pre">${escapeHtml(JSON.stringify(sample, null, 2))}</pre>` : ''}
          </div>
        `;
      }).join('');

      body.innerHTML = `
        <p class="small muted" style="margin-top:0;">
          Exact keys returned by V2Track <code>AFFJSON/dataJSON.aspx</code> (checked ${escapeHtml(data.apiSchema.checkedAt)}).
          Any matching <code>Accel / Gyro / Pitch / Roll / Yaw / ROC</code> fields are saved into D1 automatically on every sync.
        </p>
        ${serversHtml}
      `;
    } catch (err) {
      body.innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
    }
  }

  // ── Bootstrap ──────────────────────────────────────────────────────────────
  async function init() {
    try {
      state.devKey = sessionStorage.getItem('pilot_dev_key') || '';
      if (state.devKey) document.getElementById('devKeyInput').value = state.devKey;
    } catch { /* ignore */ }

    const today = getNptTodayStr();
    state.apiStartDate = shiftDateStr(today, -6);
    state.apiEndDate = today;
    document.getElementById('apiStartDate').value = state.apiStartDate;
    document.getElementById('apiEndDate').value = state.apiEndDate;
    document.getElementById('rawCellOnlyToggle').checked = state.rawCellOnly;

    bindEvents();

    // Load only user-uploaded CSV overlays (skip legacy hardcoded sample ID)
    const saved = await loadDatasetsFromDb();
    state.datasets = [];
    for (const s of saved) {
      if (s.source === 'sample' || s.id === 'sample-v2track-2026-12-28') {
        await deleteDatasetFromDb(s.id);
        continue;
      }
      try {
        state.datasets.push(parseV2TrackDataset(s));
      } catch {
        // Skip corrupted cached entry
      }
    }

    // Fetch live V2Track API data as the primary source
    await loadLiveApiData({ force: false });
    if (state.datasets.length > 0 && state.allFlights.length === 0) {
      rebuildFlightsIndex();
      autoSelectBestSector();
      renderAll();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
