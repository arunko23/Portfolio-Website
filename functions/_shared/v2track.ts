export interface V2TrackProperties {
  esn?: string;
  unitId?: string;
  v2TripId?: number;
  v2Sequence?: number;
  posTime?: string;
  dataCtrTime?: string;
  alt?: number;
  spd?: number;
  cog?: number;
  rpt?: string;
  src?: string;
  fix?: string;
  v2EventCode?: number;
  v2TxMethod?: string;
  v2NearName?: string;
  v2NearDistance?: string;
  v2NearBearing?: string;
  v2DistTravelled?: string;
  v2PilotName?: string;
  // Optional telemetry / IMU fields if returned by V2Track AFFJSON payload
  roc?: number | string;
  accelX?: number | string;
  accelY?: number | string;
  accelZ?: number | string;
  gyroX?: number | string;
  gyroY?: number | string;
  gyroZ?: number | string;
  pitch?: number | string;
  roll?: number | string;
  yaw?: number | string;
  [key: string]: unknown;
}

export interface V2TrackFeature {
  type: string;
  geometry?: {
    type?: string;
    coordinates?: number[];
  };
  properties?: V2TrackProperties;
}

interface V2TrackResponse {
  type?: string;
  features?: V2TrackFeature[];
}

export interface CursorRow {
  server_host: string;
  last_data_ctr_time: string | null;
  last_polled_at: number | null;
  last_error: string | null;
}

export interface PositionRow {
  esn: string;
  unit_id: string;
  v2_trip_id: number;
  v2_sequence: number;
  pos_time: string;
  data_ctr_time: string;
  lat: number;
  lng: number;
  alt: number | null;
  spd: number | null;
  cog: number | null;
  rpt: string | null;
  src: string | null;
  fix: string | null;
  v2_event_code: number | null;
  v2_tx_method: string | null;
  v2_near_name: string | null;
  v2_near_distance: string | null;
  v2_near_bearing: string | null;
  v2_dist_travelled: string | null;
  v2_pilot_name: string | null;
  roc?: number | null;
  accel_x?: number | null;
  accel_y?: number | null;
  accel_z?: number | null;
  gyro_x?: number | null;
  gyro_y?: number | null;
  gyro_z?: number | null;
  pitch?: number | null;
  roll?: number | null;
  yaw?: number | null;
  extra_json?: string | null;
}

export const V2TRACK_SERVERS = [
  "api1.v2track.com",
  "api2.v2track.com",
  "api3.v2track.com",
] as const;

export const TARGET_AIRCRAFT = ["9N-AMT", "9N-AML", "9N-AJJ"] as const;
export type TargetAircraftReg = (typeof TARGET_AIRCRAFT)[number];

function createAircraftRecord<T>(init: () => T): Record<TargetAircraftReg, T> {
  const out = {} as Record<TargetAircraftReg, T>;
  for (const reg of TARGET_AIRCRAFT) out[reg] = init();
  return out;
}

const POLL_COOLDOWN_MS = 25_000;
const TRAIL_WINDOW_MS = 6 * 60 * 60 * 1000;
const TRAIL_MAX_POINTS = 200;
const TRAIL_BACKFILL_KEY = "__backfill_v1__";
const INITIAL_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8_000;
const NPT_OFFSET_MS = (5 * 60 + 45) * 60 * 1000; // Nepal Time UTC+05:45

const TAKEOFF_SPEED_KT = 10;
const LANDING_SPEED_KT = 7;
const MAX_SEGMENT_GAP_MS = 20 * 60 * 1000; // 20 minutes
const MAX_EVENT_GAP_MS = 90 * 60 * 1000; // 90 minutes when explicit takeoff/landing events track same trip
const MIN_LEG_DURATION_MS = 60 * 1000; // 1 minute

// Hardware v2track AFF JSON event codes observed on 9N-AMT & 9N-AML:
//   1 = Power On / Engine Start (0 kt)
//   2 = Takeoff (5-8 kt)
//   3 = Periodic position
//   4 = Enroute / Speed threshold
//   5 = Landing (1-2 kt)
//  11 = Engine Stop / Stationary (0 kt)
const V2_EVENT_ENGINE_START = 1;
const V2_EVENT_TAKEOFF = 2;
const V2_EVENT_LANDING = 5;
const V2_EVENT_ENGINE_STOP = 11;

let v2TablesEnsured = false;

export async function ensureV2TrackTables(db: D1Database): Promise<void> {
  if (v2TablesEnsured) return;

  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS v2track_cursors (
        server_host        TEXT PRIMARY KEY,
        last_data_ctr_time TEXT,
        last_polled_at     INTEGER DEFAULT 0,
        last_error         TEXT
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS v2track_positions (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        esn               TEXT NOT NULL,
        unit_id           TEXT NOT NULL,
        v2_trip_id        INTEGER NOT NULL DEFAULT 0,
        v2_sequence       INTEGER NOT NULL DEFAULT 0,
        pos_time          TEXT NOT NULL,
        data_ctr_time     TEXT NOT NULL,
        lat               REAL NOT NULL,
        lng               REAL NOT NULL,
        alt               REAL,
        spd               REAL,
        cog               REAL,
        rpt               TEXT,
        src               TEXT,
        fix               TEXT,
        v2_event_code     INTEGER,
        v2_tx_method      TEXT,
        v2_near_name      TEXT,
        v2_near_distance  TEXT,
        v2_near_bearing   TEXT,
        v2_dist_travelled TEXT,
        v2_pilot_name     TEXT,
        roc               REAL,
        accel_x           REAL,
        accel_y           REAL,
        accel_z           REAL,
        gyro_x            REAL,
        gyro_y            REAL,
        gyro_z            REAL,
        pitch             REAL,
        roll              REAL,
        yaw               REAL,
        extra_json        TEXT,
        created_at        DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `),
    db.prepare(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_v2track_dedup
      ON v2track_positions (esn, v2_trip_id, v2_sequence, pos_time)
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_v2track_unit_time
      ON v2track_positions (esn, pos_time DESC)
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_v2track_pos_time
      ON v2track_positions (pos_time ASC)
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_v2track_pilot_time
      ON v2track_positions (pos_time DESC)
      WHERE v2_pilot_name IS NOT NULL AND v2_pilot_name != ''
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_v2track_unit_activity
      ON v2track_positions (unit_id, pos_time DESC)
      WHERE v2_event_code IN (1, 2, 4, 5, 11) OR spd > 5
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS v2track_latest (
        esn                TEXT PRIMARY KEY,
        unit_id            TEXT NOT NULL,
        v2_trip_id         INTEGER NOT NULL DEFAULT 0,
        v2_sequence        INTEGER NOT NULL DEFAULT 0,
        pos_time           TEXT NOT NULL,
        data_ctr_time      TEXT NOT NULL,
        lat                REAL NOT NULL,
        lng                REAL NOT NULL,
        alt                REAL,
        spd                REAL,
        cog                REAL,
        rpt                TEXT,
        src                TEXT,
        fix                TEXT,
        v2_event_code      INTEGER,
        v2_tx_method       TEXT,
        v2_near_name       TEXT,
        v2_near_distance   TEXT,
        v2_near_bearing    TEXT,
        v2_dist_travelled  TEXT,
        v2_pilot_name      TEXT,
        last_pilot_name    TEXT,
        last_pilot_trip_id INTEGER,
        updated_at         TEXT NOT NULL
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS daily_flight_reports (
        report_date       TEXT PRIMARY KEY,
        sent_at           TEXT NOT NULL,
        recipients_count  INTEGER NOT NULL DEFAULT 0,
        failed_count      INTEGER NOT NULL DEFAULT 0,
        trigger_source    TEXT NOT NULL DEFAULT 'scheduled',
        scheduled_sent_at TEXT,
        summary_json      TEXT NOT NULL
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS aircraft_activity_state (
        aircraft         TEXT PRIMARY KEY,
        last_started_at  TEXT NOT NULL,
        last_started_npt TEXT NOT NULL,
        last_event_note  TEXT,
        updated_at       TEXT NOT NULL
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS v2track_trails (
        esn         TEXT PRIMARY KEY,
        points_json TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS v2track_pilot_overrides (
        override_key TEXT PRIMARY KEY,
        esn          TEXT NOT NULL,
        v2_trip_id   INTEGER NOT NULL,
        aircraft     TEXT,
        pilot_name   TEXT NOT NULL,
        updated_by   TEXT,
        updated_at   TEXT NOT NULL
      )
    `),
    ...V2TRACK_SERVERS.map((host) =>
      db.prepare(`INSERT OR IGNORE INTO v2track_cursors (server_host) VALUES (?)`).bind(host)
    ),
  ]);

  // Safe migrations for existing production v2track_positions tables
  const extraCols = [
    "roc REAL",
    "accel_x REAL",
    "accel_y REAL",
    "accel_z REAL",
    "gyro_x REAL",
    "gyro_y REAL",
    "gyro_z REAL",
    "pitch REAL",
    "roll REAL",
    "yaw REAL",
    "extra_json TEXT",
  ];
  for (const colDef of extraCols) {
    try {
      await db.prepare(`ALTER TABLE v2track_positions ADD COLUMN ${colDef}`).run();
    } catch {
      // Column already exists
    }
  }

  v2TablesEnsured = true;
}

async function pollSingleServer(
  host: string,
  user: string,
  pw: string,
  initialSince: string,
  maxPages: number
): Promise<{
  host: string;
  features: V2TrackFeature[];
  maxDataCtrTime: string | null;
  error: string | null;
}> {
  const collected: V2TrackFeature[] = [];
  let cursor = initialSince;
  let maxDataCtrTime: string | null = null;

  try {
    for (let page = 0; page < maxPages; page++) {
      const url = `https://${host}/AFFJSON/dataJSON.aspx?user=${encodeURIComponent(
        user
      )}&pw=${encodeURIComponent(pw)}&since=${encodeURIComponent(cursor)}`;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

      let res: Response;
      try {
        res = await fetch(url, {
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status} from ${host}`);
      }

      const data = (await res.json()) as V2TrackResponse;
      const features = Array.isArray(data?.features) ? data.features : [];
      if (features.length === 0) break;

      collected.push(...features);

      let pageMaxCtr: string | null = null;
      for (const f of features) {
        const ctr = f?.properties?.dataCtrTime;
        if (ctr && (!pageMaxCtr || ctr > pageMaxCtr)) {
          pageMaxCtr = ctr;
        }
      }

      if (pageMaxCtr && (!maxDataCtrTime || pageMaxCtr > maxDataCtrTime)) {
        maxDataCtrTime = pageMaxCtr;
      }

      if (features.length < 500 || !pageMaxCtr || pageMaxCtr <= cursor) {
        break;
      }
      cursor = pageMaxCtr;
    }

    return { host, features: collected, maxDataCtrTime, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { host, features: collected, maxDataCtrTime, error: message };
  }
}

function toNumberOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function toStringOrNull(val: unknown): string | null {
  if (val === null || val === undefined || val === "") return null;
  return String(val);
}

const KNOWN_V2_KEYS = new Set([
  "esn", "unitId", "v2TripId", "v2Sequence", "posTime", "dataCtrTime",
  "alt", "spd", "cog", "rpt", "src", "fix", "v2EventCode", "v2TxMethod",
  "v2NearName", "v2NearDistance", "v2NearBearing", "v2DistTravelled", "v2PilotName",
]);

function pickNumericProp(p: Record<string, unknown>, aliases: string[]): number | null {
  for (const k of aliases) {
    if (k in p) {
      const v = toNumberOrNull(p[k]);
      if (v !== null) return v;
    }
  }
  const lowerEntries = Object.entries(p).map(([k, v]) => [k.toLowerCase(), v] as const);
  for (const alias of aliases) {
    const target = alias.toLowerCase();
    const hit = lowerEntries.find(([k]) => k === target);
    if (hit) {
      const v = toNumberOrNull(hit[1]);
      if (v !== null) return v;
    }
  }
  return null;
}

function extractExtraJson(p: Record<string, unknown>): string | null {
  const extra: Record<string, unknown> = {};
  let count = 0;
  for (const [k, v] of Object.entries(p)) {
    if (KNOWN_V2_KEYS.has(k) || v === null || v === undefined || v === "") continue;
    extra[k] = v;
    count++;
  }
  if (count === 0) return null;
  try {
    const s = JSON.stringify(extra);
    return s.length <= 2000 ? s : s.slice(0, 2000);
  } catch {
    return null;
  }
}

export async function inspectV2TrackApiSchema(
  user: string,
  pw: string,
  lookbackHours = 24
): Promise<{
  checkedAt: string;
  servers: Array<{
    host: string;
    featureCount: number;
    propertyKeys: string[];
    sampleCell: Record<string, unknown> | null;
    sampleSat: Record<string, unknown> | null;
    error: string | null;
  }>;
}> {
  const since = new Date(Date.now() - Math.max(1, lookbackHours) * 3600_000).toISOString();
  const results = await Promise.all(
    V2TRACK_SERVERS.map(async (host) => {
      const res = await pollSingleServer(host, user, pw, since, 1);
      const keySet = new Set<string>();
      let sampleCell: Record<string, unknown> | null = null;
      let sampleSat: Record<string, unknown> | null = null;
      for (const f of res.features) {
        const p = f?.properties;
        if (!p || typeof p !== "object") continue;
        for (const k of Object.keys(p)) keySet.add(k);
        const tx = String(p.v2TxMethod || p.src || "").toLowerCase();
        if (!sampleCell && tx.includes("cell")) sampleCell = p as Record<string, unknown>;
        if (!sampleSat && tx.includes("sat")) sampleSat = p as Record<string, unknown>;
      }
      if (!sampleCell && !sampleSat && res.features[0]?.properties) {
        sampleCell = res.features[0].properties as Record<string, unknown>;
      }
      return {
        host,
        featureCount: res.features.length,
        propertyKeys: Array.from(keySet).sort(),
        sampleCell,
        sampleSat,
        error: res.error,
      };
    })
  );
  return { checkedAt: new Date().toISOString(), servers: results };
}

async function storeDeduplicatedFeatures(
  db: D1Database,
  features: V2TrackFeature[]
): Promise<number> {
  const uniqueMap = new Map<
    string,
    {
      esn: string;
      unitId: string;
      tripId: number;
      seq: number;
      posTime: string;
      dataCtrTime: string;
      lat: number;
      lng: number;
      alt: number | null;
      spd: number | null;
      cog: number | null;
      rpt: string | null;
      src: string | null;
      fix: string | null;
      eventCode: number | null;
      txMethod: string | null;
      nearName: string | null;
      nearDistance: string | null;
      nearBearing: string | null;
      distTravelled: string | null;
      pilotName: string | null;
      roc: number | null;
      accelX: number | null;
      accelY: number | null;
      accelZ: number | null;
      gyroX: number | null;
      gyroY: number | null;
      gyroZ: number | null;
      pitch: number | null;
      roll: number | null;
      yaw: number | null;
      extraJson: string | null;
    }
  >();

  for (const f of features) {
    const coords = f?.geometry?.coordinates;
    const p = f?.properties;
    if (!coords || coords.length < 2 || !p?.esn || !p?.posTime || !p?.dataCtrTime) {
      continue;
    }

    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
      continue;
    }

    const esn = String(p.esn);
    const unitId = String(p.unitId || esn);
    const tripId = Number.isFinite(Number(p.v2TripId)) ? Number(p.v2TripId) : 0;
    const seq = Number.isFinite(Number(p.v2Sequence)) ? Number(p.v2Sequence) : 0;
    const posTime = String(p.posTime);
    const dataCtrTime = String(p.dataCtrTime);
    const dedupKey = `${esn}|${tripId}|${seq}|${posTime}`;
    const incomingPilot = cleanPilotName(toStringOrNull(p.v2PilotName));

    const existing = uniqueMap.get(dedupKey);
    if (existing) {
      const isNewer = dataCtrTime > existing.dataCtrTime;
      const fillsMissingPilot = !existing.pilotName && Boolean(incomingPilot);
      if (!isNewer && !fillsMissingPilot) continue;
    }

    const pRec = p as Record<string, unknown>;
    uniqueMap.set(dedupKey, {
      esn,
      unitId,
      tripId,
      seq,
      posTime,
      dataCtrTime: existing && existing.dataCtrTime > dataCtrTime ? existing.dataCtrTime : dataCtrTime,
      lat,
      lng,
      alt: toNumberOrNull(p.alt ?? coords[2]),
      spd: toNumberOrNull(p.spd),
      cog: toNumberOrNull(p.cog),
      rpt: toStringOrNull(p.rpt),
      src: toStringOrNull(p.src),
      fix: toStringOrNull(p.fix),
      eventCode: toNumberOrNull(p.v2EventCode),
      txMethod: toStringOrNull(p.v2TxMethod),
      nearName: toStringOrNull(p.v2NearName),
      nearDistance: toStringOrNull(p.v2NearDistance),
      nearBearing: toStringOrNull(p.v2NearBearing),
      distTravelled: toStringOrNull(p.v2DistTravelled),
      pilotName: incomingPilot || existing?.pilotName || null,
      roc: pickNumericProp(pRec, ["roc", "v2Roc", "ROC", "vsi", "climbRate", "verticalSpeed", "v2ClimbRate"]),
      accelX: pickNumericProp(pRec, ["accelX", "v2AccelX", "AccelX", "ax", "aX", "accX", "slx", "v2AccX"]),
      accelY: pickNumericProp(pRec, ["accelY", "v2AccelY", "AccelY", "ay", "aY", "accY", "sly", "v2AccY"]),
      accelZ: pickNumericProp(pRec, ["accelZ", "v2AccelZ", "AccelZ", "az", "aZ", "accZ", "slz", "v2AccZ"]),
      gyroX: pickNumericProp(pRec, ["gyroX", "v2GyroX", "GyroX", "gx", "gX", "v2GyrX"]),
      gyroY: pickNumericProp(pRec, ["gyroY", "v2GyroY", "GyroY", "gy", "gY", "v2GyrY"]),
      gyroZ: pickNumericProp(pRec, ["gyroZ", "v2GyroZ", "GyroZ", "gz", "gZ", "v2GyrZ"]),
      pitch: pickNumericProp(pRec, ["pitch", "v2Pitch", "Pitch"]),
      roll: pickNumericProp(pRec, ["roll", "v2Roll", "Roll", "bank"]),
      yaw: pickNumericProp(pRec, ["yaw", "v2Yaw", "Yaw"]),
      extraJson: extractExtraJson(pRec),
    });
  }

  const rows = Array.from(uniqueMap.values());
  if (rows.length === 0) return 0;

  const insertSql = `
    INSERT INTO v2track_positions (
      esn, unit_id, v2_trip_id, v2_sequence, pos_time, data_ctr_time,
      lat, lng, alt, spd, cog, rpt, src, fix,
      v2_event_code, v2_tx_method, v2_near_name, v2_near_distance,
      v2_near_bearing, v2_dist_travelled, v2_pilot_name,
      roc, accel_x, accel_y, accel_z, gyro_x, gyro_y, gyro_z,
      pitch, roll, yaw, extra_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(esn, v2_trip_id, v2_sequence, pos_time) DO UPDATE SET
      data_ctr_time = CASE WHEN excluded.data_ctr_time > v2track_positions.data_ctr_time THEN excluded.data_ctr_time ELSE v2track_positions.data_ctr_time END,
      v2_pilot_name = COALESCE(NULLIF(excluded.v2_pilot_name, ''), v2track_positions.v2_pilot_name),
      v2_event_code = COALESCE(excluded.v2_event_code, v2track_positions.v2_event_code),
      roc = COALESCE(excluded.roc, v2track_positions.roc),
      accel_x = COALESCE(excluded.accel_x, v2track_positions.accel_x),
      accel_y = COALESCE(excluded.accel_y, v2track_positions.accel_y),
      accel_z = COALESCE(excluded.accel_z, v2track_positions.accel_z),
      gyro_x = COALESCE(excluded.gyro_x, v2track_positions.gyro_x),
      gyro_y = COALESCE(excluded.gyro_y, v2track_positions.gyro_y),
      gyro_z = COALESCE(excluded.gyro_z, v2track_positions.gyro_z),
      pitch = COALESCE(excluded.pitch, v2track_positions.pitch),
      roll = COALESCE(excluded.roll, v2track_positions.roll),
      yaw = COALESCE(excluded.yaw, v2track_positions.yaw),
      extra_json = COALESCE(excluded.extra_json, v2track_positions.extra_json)
  `;

  const CHUNK_SIZE = 80;
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const chunk = rows.slice(i, i + CHUNK_SIZE);
    await db.batch(
      chunk.map((r) =>
        db
          .prepare(insertSql)
          .bind(
            r.esn,
            r.unitId,
            r.tripId,
            r.seq,
            r.posTime,
            r.dataCtrTime,
            r.lat,
            r.lng,
            r.alt,
            r.spd,
            r.cog,
            r.rpt,
            r.src,
            r.fix,
            r.eventCode,
            r.txMethod,
            r.nearName,
            r.nearDistance,
            r.nearBearing,
            r.distTravelled,
            r.pilotName,
            r.roc,
            r.accelX,
            r.accelY,
            r.accelZ,
            r.gyroX,
            r.gyroY,
            r.gyroZ,
            r.pitch,
            r.roll,
            r.yaw,
            r.extraJson
          )
      )
    );
  }

  // Record latest engine-start / flight / ground-run activity per tracked aircraft
  const latestStartByAc = new Map<TargetAircraftReg, { posTime: string; note: string }>();
  for (const r of rows) {
    const reg = classifyAircraftRegistration(r.unitId);
    if (!reg) continue;
    const isStartSignal =
      r.eventCode === V2_EVENT_ENGINE_START ||
      r.eventCode === V2_EVENT_TAKEOFF ||
      r.eventCode === V2_EVENT_LANDING ||
      r.eventCode === V2_EVENT_ENGINE_STOP ||
      r.eventCode === 4 ||
      classifyRptEvent(r.rpt, r.eventCode) !== "other" ||
      (r.spd !== null && r.spd > 5);
    if (!isStartSignal) continue;
    const prev = latestStartByAc.get(reg);
    if (!prev || r.posTime > prev.posTime) {
      const note =
        r.eventCode !== null
          ? `event ${r.eventCode}${r.pilotName ? ` (${r.pilotName})` : ""}`
          : r.rpt || "activity";
      latestStartByAc.set(reg, { posTime: r.posTime, note });
    }
  }

  if (latestStartByAc.size > 0) {
    const nowIso = new Date().toISOString();
    const activityStmts: D1PreparedStatement[] = [];
    for (const [reg, info] of latestStartByAc.entries()) {
      const posMs = Date.parse(info.posTime);
      const nptDate = Number.isFinite(posMs) ? getTodayNptDate(posMs) : getTodayNptDate();
      activityStmts.push(
        db
          .prepare(
            `INSERT INTO aircraft_activity_state (aircraft, last_started_at, last_started_npt, last_event_note, updated_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(aircraft) DO UPDATE SET
               last_started_at = CASE WHEN excluded.last_started_at > aircraft_activity_state.last_started_at THEN excluded.last_started_at ELSE aircraft_activity_state.last_started_at END,
               last_started_npt = CASE WHEN excluded.last_started_at > aircraft_activity_state.last_started_at THEN excluded.last_started_npt ELSE aircraft_activity_state.last_started_npt END,
               last_event_note = CASE WHEN excluded.last_started_at > aircraft_activity_state.last_started_at THEN excluded.last_event_note ELSE aircraft_activity_state.last_event_note END,
               updated_at = excluded.updated_at`
          )
          .bind(reg, info.posTime, nptDate, info.note, nowIso)
      );
    }
    await db.batch(activityStmts);
  }

  // Maintain compact 1-row-per-ESN snapshot table so Live Fleet never scans v2track_positions
  const latestByEsn = new Map<string, (typeof rows)[number]>();
  const latestPilotByEsn = new Map<
    string,
    { posTime: string; dataCtrTime: string; seq: number; pilotName: string; tripId: number }
  >();
  for (const r of rows) {
    const prev = latestByEsn.get(r.esn);
    if (
      !prev ||
      r.posTime > prev.posTime ||
      (r.posTime === prev.posTime &&
        (r.dataCtrTime > prev.dataCtrTime ||
          (r.dataCtrTime === prev.dataCtrTime && r.seq >= prev.seq)))
    ) {
      latestByEsn.set(r.esn, r);
    }
    if (r.pilotName) {
      const prevPilot = latestPilotByEsn.get(r.esn);
      if (
        !prevPilot ||
        r.posTime > prevPilot.posTime ||
        (r.posTime === prevPilot.posTime &&
          (r.dataCtrTime > prevPilot.dataCtrTime ||
            (r.dataCtrTime === prevPilot.dataCtrTime && r.seq >= prevPilot.seq)))
      ) {
        latestPilotByEsn.set(r.esn, {
          posTime: r.posTime,
          dataCtrTime: r.dataCtrTime,
          seq: r.seq,
          pilotName: r.pilotName,
          tripId: r.tripId,
        });
      }
    }
  }
  if (latestByEsn.size > 0) {
    const updatedNow = new Date().toISOString();
    const latestStmts: D1PreparedStatement[] = [];
    for (const r of latestByEsn.values()) {
      const lp = latestPilotByEsn.get(r.esn);
      latestStmts.push(
        db
          .prepare(
            `INSERT INTO v2track_latest (
               esn, unit_id, v2_trip_id, v2_sequence, pos_time, data_ctr_time,
               lat, lng, alt, spd, cog, rpt, src, fix,
               v2_event_code, v2_tx_method, v2_near_name, v2_near_distance,
               v2_near_bearing, v2_dist_travelled, v2_pilot_name,
               last_pilot_name, last_pilot_trip_id, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(esn) DO UPDATE SET
               unit_id = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.unit_id ELSE v2track_latest.unit_id END,
               v2_trip_id = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.v2_trip_id ELSE v2track_latest.v2_trip_id END,
               v2_sequence = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.v2_sequence ELSE v2track_latest.v2_sequence END,
               pos_time = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.pos_time ELSE v2track_latest.pos_time END,
               data_ctr_time = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.data_ctr_time ELSE v2track_latest.data_ctr_time END,
               lat = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.lat ELSE v2track_latest.lat END,
               lng = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.lng ELSE v2track_latest.lng END,
               alt = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.alt ELSE v2track_latest.alt END,
               spd = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.spd ELSE v2track_latest.spd END,
               cog = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.cog ELSE v2track_latest.cog END,
               rpt = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.rpt ELSE v2track_latest.rpt END,
               src = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.src ELSE v2track_latest.src END,
               fix = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.fix ELSE v2track_latest.fix END,
               v2_event_code = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.v2_event_code ELSE v2track_latest.v2_event_code END,
               v2_tx_method = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.v2_tx_method ELSE v2track_latest.v2_tx_method END,
               v2_near_name = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.v2_near_name ELSE v2track_latest.v2_near_name END,
               v2_near_distance = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.v2_near_distance ELSE v2track_latest.v2_near_distance END,
               v2_near_bearing = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.v2_near_bearing ELSE v2track_latest.v2_near_bearing END,
               v2_dist_travelled = CASE WHEN excluded.pos_time >= v2track_latest.pos_time THEN excluded.v2_dist_travelled ELSE v2track_latest.v2_dist_travelled END,
               v2_pilot_name = CASE
                 WHEN excluded.pos_time >= v2track_latest.pos_time THEN
                   CASE
                     WHEN NULLIF(excluded.v2_pilot_name, '') IS NOT NULL THEN excluded.v2_pilot_name
                     WHEN excluded.v2_trip_id = v2track_latest.v2_trip_id THEN v2track_latest.v2_pilot_name
                     ELSE NULL
                   END
                 ELSE v2track_latest.v2_pilot_name
               END,
               last_pilot_name = CASE
                 WHEN excluded.pos_time >= v2track_latest.pos_time AND NULLIF(excluded.last_pilot_name, '') IS NOT NULL THEN excluded.last_pilot_name
                 WHEN NULLIF(v2track_latest.last_pilot_name, '') IS NULL THEN excluded.last_pilot_name
                 ELSE v2track_latest.last_pilot_name
               END,
               last_pilot_trip_id = CASE
                 WHEN excluded.pos_time >= v2track_latest.pos_time AND NULLIF(excluded.last_pilot_name, '') IS NOT NULL THEN excluded.last_pilot_trip_id
                 WHEN NULLIF(v2track_latest.last_pilot_name, '') IS NULL THEN excluded.last_pilot_trip_id
                 ELSE v2track_latest.last_pilot_trip_id
               END,
               updated_at = excluded.updated_at`
          )
          .bind(
            r.esn,
            r.unitId,
            r.tripId,
            r.seq,
            r.posTime,
            r.dataCtrTime,
            r.lat,
            r.lng,
            r.alt,
            r.spd,
            r.cog,
            r.rpt,
            r.src,
            r.fix,
            r.eventCode,
            r.txMethod,
            r.nearName,
            r.nearDistance,
            r.nearBearing,
            r.distTravelled,
            r.pilotName,
            lp?.pilotName || null,
            lp?.tripId ?? null,
            updatedNow
          )
      );
    }
    await db.batch(latestStmts);
    await reconcileLatestPilots(db, Array.from(latestByEsn.keys()));
  }

  // Maintain compact 1-row-per-ESN 6h trail snapshot table so /aircraft never scans v2track_positions
  const nowMs = Date.now();
  const trailCutoffMs = nowMs - TRAIL_WINDOW_MS;
  const recentPointsByEsn = new Map<string, TrailPoint[]>();
  for (const r of rows) {
    if (r.esn.startsWith("__")) continue;
    const tMs = Date.parse(r.posTime);
    if (!Number.isFinite(tMs) || tMs < trailCutoffMs) continue;
    const list = recentPointsByEsn.get(r.esn) || [];
    list.push([r.lng, r.lat, r.posTime]);
    recentPointsByEsn.set(r.esn, list);
  }

  if (recentPointsByEsn.size > 0) {
    const targetEsns = Array.from(recentPointsByEsn.keys());
    const placeholders = targetEsns.map(() => "?").join(", ");
    const { results: existingTrailRows } = await db
      .prepare(`SELECT esn, points_json FROM v2track_trails WHERE esn IN (${placeholders})`)
      .bind(...targetEsns)
      .all<{ esn: string; points_json: string }>();

    const existingJsonByEsn = new Map<string, string>();
    for (const row of existingTrailRows || []) {
      existingJsonByEsn.set(row.esn, row.points_json);
    }

    const updatedNow = new Date(nowMs).toISOString();
    const trailStmts: D1PreparedStatement[] = [];
    for (const [esn, incoming] of recentPointsByEsn.entries()) {
      const prevJson = existingJsonByEsn.get(esn) || null;
      const existingPts = parseTrailPoints(prevJson);
      const merged = mergeTrailPoints(existingPts, incoming, trailCutoffMs, TRAIL_MAX_POINTS);
      const nextJson = JSON.stringify(merged);
      if (nextJson === prevJson) continue;
      trailStmts.push(
        db
          .prepare(
            `INSERT INTO v2track_trails (esn, points_json, updated_at)
             VALUES (?, ?, ?)
             ON CONFLICT(esn) DO UPDATE SET
               points_json = excluded.points_json,
               updated_at = excluded.updated_at`
          )
          .bind(esn, nextJson, updatedNow)
      );
    }
    if (trailStmts.length > 0) {
      await db.batch(trailStmts);
    }
  }

  return rows.length;
}

export async function pollAndSyncV2Track(
  db: D1Database,
  user: string,
  pw: string,
  options?: {
    force?: boolean;
    sinceOverride?: string;
    maxPagesPerServer?: number;
    skipPrune?: boolean;
  }
): Promise<{ polledNow: boolean; fetchedCount: number; now: number }> {
  await ensureV2TrackTables(db);

  const now = Date.now();
  const force = Boolean(options?.force);
  const maxPages = options?.maxPagesPerServer ?? 3;

  const { results: cursorRows } = await db
    .prepare("SELECT server_host, last_data_ctr_time, last_polled_at, last_error FROM v2track_cursors")
    .all<CursorRow>();

  const cursorByHost = new Map<string, CursorRow>();
  let latestPolledAt = 0;
  for (const row of cursorRows || []) {
    cursorByHost.set(row.server_host, row);
    if (row.last_polled_at && row.last_polled_at > latestPolledAt) {
      latestPolledAt = row.last_polled_at;
    }
  }

  if (!force && now - latestPolledAt < POLL_COOLDOWN_MS) {
    return { polledNow: false, fetchedCount: 0, now };
  }

  const defaultSince = new Date(now - INITIAL_LOOKBACK_MS).toISOString();
  await db.prepare("UPDATE v2track_cursors SET last_polled_at = ?").bind(now).run();

  const results = await Promise.all(
    V2TRACK_SERVERS.map((host) => {
      const existingSince = cursorByHost.get(host)?.last_data_ctr_time || null;
      let querySince = existingSince || defaultSince;
      if (options?.sinceOverride && options.sinceOverride < querySince) {
        querySince = options.sinceOverride;
      }
      return pollSingleServer(host, user, pw, querySince, maxPages);
    })
  );

  const allFeatures: V2TrackFeature[] = [];
  const cursorUpdates: D1PreparedStatement[] = [];

  for (const r of results) {
    allFeatures.push(...r.features);
    const prev = cursorByHost.get(r.host)?.last_data_ctr_time || null;
    const nextCursor =
      r.maxDataCtrTime && (!prev || r.maxDataCtrTime > prev)
        ? r.maxDataCtrTime
        : prev;

    cursorUpdates.push(
      db
        .prepare(
          `UPDATE v2track_cursors
           SET last_data_ctr_time = ?, last_polled_at = ?, last_error = ?
           WHERE server_host = ?`
        )
        .bind(nextCursor, now, r.error, r.host)
    );
  }

  let storedCount = 0;
  if (allFeatures.length > 0) {
    storedCount = await storeDeduplicatedFeatures(db, allFeatures);
  }

  if (cursorUpdates.length > 0) {
    await db.batch(cursorUpdates);
  }

  // Never auto-delete previous-month telemetry inside live polling;
  // cleanup runs explicitly only after Google Drive archiving succeeds.

  return { polledNow: true, fetchedCount: storedCount, now };
}

// ── Nepal Time & Monthly Retention Helpers ────────────────────────────────────

export function getTodayNptDate(nowMs = Date.now()): string {
  const npt = new Date(nowMs + NPT_OFFSET_MS);
  const y = npt.getUTCFullYear();
  const m = String(npt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(npt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function shiftNptDate(nptDate: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(nptDate || "").trim());
  if (!match) throw new Error("Invalid date format (expected YYYY-MM-DD)");
  const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + deltaDays);
  const d = new Date(utc);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

export function enumerateNptDates(startDate: string, endDate: string, maxDays = 366): string[] {
  const startBounds = getNptDayUtcBounds(startDate);
  const endBounds = getNptDayUtcBounds(endDate);
  if (startBounds.startMs > endBounds.startMs) {
    throw new Error("Start date must be on or before end date");
  }
  const dayCount = Math.round((endBounds.startMs - startBounds.startMs) / (24 * 60 * 60 * 1000)) + 1;
  if (dayCount > maxDays) {
    throw new Error(`Date range cannot exceed ${maxDays} days`);
  }
  const dates: string[] = [];
  for (let i = 0; i < dayCount; i++) {
    dates.push(shiftNptDate(startBounds.nptDate, i));
  }
  return dates;
}

export function getPreviousWeekRangeNpt(nowMs = Date.now()): {
  startDate: string;
  endDate: string;
  weekKey: string;
} {
  const today = getTodayNptDate(nowMs);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today)!;
  const dow = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay();
  const currentSunday = shiftNptDate(today, -dow);
  const prevSunday = shiftNptDate(currentSunday, -7);
  const prevSaturday = shiftNptDate(currentSunday, -1);
  return {
    startDate: prevSunday,
    endDate: prevSaturday,
    weekKey: `weekly:${currentSunday}`,
  };
}

export function getPreviousMonthRangeNpt(nowMs = Date.now()): {
  monthKey: string;
  monthLabel: string;
  startDate: string;
  endDate: string;
} {
  const today = getTodayNptDate(nowMs);
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const lastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
  const ym = `${prevYear}-${String(prevMonth).padStart(2, "0")}`;
  const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  return {
    monthKey: `monthly:${ym}`,
    monthLabel: `${monthNames[prevMonth - 1]} ${prevYear}`,
    startDate: `${ym}-01`,
    endDate: `${ym}-${String(lastDay).padStart(2, "0")}`,
  };
}

export function getCurrentMonthRangeNpt(nowMs = Date.now()): {
  startDate: string;
  endDate: string;
} {
  const today = getTodayNptDate(nowMs);
  return {
    startDate: `${today.slice(0, 7)}-01`,
    endDate: today,
  };
}

export function getNptRetentionInfo(nowMs = Date.now()): {
  todayNpt: string;
  dayOfMonth: number;
  currentMonthStartDate: string;
  prevMonthStartDate: string;
  activeCutoffDate: string;
  activeCutoffIso: string;
  nextPurgeDate: string;
} {
  const todayNpt = getTodayNptDate(nowMs);
  const year = Number(todayNpt.slice(0, 4));
  const month = Number(todayNpt.slice(5, 7));
  const dayOfMonth = Number(todayNpt.slice(8, 10));

  const currentMonthStartDate = `${year}-${String(month).padStart(2, "0")}-01`;
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevMonthStartDate = `${prevYear}-${String(prevMonth).padStart(2, "0")}-01`;

  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextMonthSecond = `${nextYear}-${String(nextMonth).padStart(2, "0")}-02`;

  // Keep full previous month throughout the 1st so monthly summary email has complete data;
  // starting on the 2nd of the month, delete all prior-month telemetry automatically.
  const activeCutoffDate = dayOfMonth >= 2 ? currentMonthStartDate : prevMonthStartDate;
  const activeCutoffIso = getNptDayUtcBounds(activeCutoffDate).startIso;
  const nextPurgeDate = dayOfMonth === 1 ? `${year}-${String(month).padStart(2, "0")}-02` : nextMonthSecond;

  return {
    todayNpt,
    dayOfMonth,
    currentMonthStartDate,
    prevMonthStartDate,
    activeCutoffDate,
    activeCutoffIso,
    nextPurgeDate,
  };
}

/**
 * Retains full-month telemetry from the 1st through the end of the month (NPT),
 * keeps it on the 1st of the next month for the monthly summary email,
 * and deletes previous-month telemetry automatically starting on the 2nd of the next month.
 */
export async function pruneExpiredTelemetry(
  db: D1Database,
  nowMs = Date.now()
): Promise<{ deletedPositions: number; activeCutoffDate: string }> {
  await ensureV2TrackTables(db);
  const info = getNptRetentionInfo(nowMs);

  const posRes = await db
    .prepare("DELETE FROM v2track_positions WHERE pos_time < ?")
    .bind(info.activeCutoffIso)
    .run();

  if (info.dayOfMonth >= 2) {
    // Keep up to 7 days of daily report summaries only for cross-month Sunday weekly rollups;
    // purge everything older than both currentMonthStartDate and 8 days ago.
    const eightDaysAgo = shiftNptDate(info.todayNpt, -8);
    const cacheCutoff =
      eightDaysAgo < info.currentMonthStartDate ? eightDaysAgo : info.currentMonthStartDate;

    await db
      .prepare(
        `DELETE FROM daily_flight_reports
         WHERE (report_date LIKE '2%' AND report_date < ?)
            OR (report_date LIKE 'weekly:%' AND substr(report_date, 8) < ?)
            OR (report_date LIKE 'monthly:%' AND substr(report_date, 9) < ?)`
      )
      .bind(cacheCutoff, shiftNptDate(info.todayNpt, -45), info.prevMonthStartDate.slice(0, 7))
      .run();
  }

  return {
    deletedPositions: Number(posRes?.meta?.changes || 0),
    activeCutoffDate: info.activeCutoffDate,
  };
}

export function getNptDayUtcBounds(nptDate: string): {
  nptDate: string;
  startMs: number;
  endMs: number;
  startIso: string;
  endIso: string;
} {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(nptDate || "").trim());
  if (!match) {
    throw new Error("Invalid date format (expected YYYY-MM-DD)");
  }
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const midnightNptAsUtc = Date.UTC(y, m - 1, d, 0, 0, 0, 0);
  const probe = new Date(midnightNptAsUtc);
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() + 1 !== m || probe.getUTCDate() !== d) {
    throw new Error("Invalid calendar date");
  }
  const startMs = midnightNptAsUtc - NPT_OFFSET_MS;
  const endMs = startMs + 24 * 60 * 60 * 1000;
  return {
    nptDate: `${match[1]}-${match[2]}-${match[3]}`,
    startMs,
    endMs,
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(endMs).toISOString(),
  };
}

export function formatNptTime(ms: number): string {
  const d = new Date(ms + NPT_OFFSET_MS);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function formatDurationParts(totalMs: number): {
  minutes: number;
  decimalHours: string;
  hhmmText: string;
} {
  const safeMs = Math.max(0, totalMs);
  const totalMinutes = Math.round(safeMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const decimalHours = (safeMs / 3_600_000).toFixed(2);
  const hhmmText = `${hours}h ${String(mins).padStart(2, "0")}m`;
  return { minutes: totalMinutes, decimalHours, hhmmText };
}

export function classifyAircraftRegistration(unitId: string | null | undefined): TargetAircraftReg | null {
  const up = String(unitId || "").toUpperCase().trim();
  if (!up) return null;
  if (up.includes("HB") || up.includes("HEARTBEAT")) return null;
  if (/(?:^|[^A-Z0-9])(9N[-\s]?AMT|AMT)(?:$|[^A-Z0-9])/.test(up)) return "9N-AMT";
  if (/(?:^|[^A-Z0-9])(9N[-\s]?AML|AML)(?:$|[^A-Z0-9])/.test(up)) return "9N-AML";
  if (/(?:^|[^A-Z0-9])(9N[-\s]?AJJ|AJJ)(?:$|[^A-Z0-9])/.test(up)) return "9N-AJJ";
  return null;
}

type EventKind = "takeoff" | "landing" | "engine_start" | "engine_stop" | "other";

export function classifyRptEvent(rpt: string | null | undefined, eventCode?: number | null): EventKind {
  const txt = String(rpt || "").toLowerCase().trim();
  if (txt) {
    if (/\b(take\s*-?\s*off|tof|airborne|lift\s*-?\s*off)\b/.test(txt)) return "takeoff";
    if (/\b(land|landing|lnd|touch\s*down|on\s*ground)\b/.test(txt)) return "landing";
    if (/\b(eng(ine)?\s*start|power\s*on|trip\s*start|start)\b/.test(txt)) return "engine_start";
    if (/\b(eng(ine)?\s*stop|shutdown|power\s*off|trip\s*end|stop)\b/.test(txt)) return "engine_stop";
  }
  if (eventCode === V2_EVENT_TAKEOFF) return "takeoff";
  if (eventCode === V2_EVENT_LANDING) return "landing";
  if (eventCode === V2_EVENT_ENGINE_START) return "engine_start";
  if (eventCode === V2_EVENT_ENGINE_STOP) return "engine_stop";
  return "other";
}

export function cleanPilotName(raw: string | null | undefined): string | null {
  const cleaned = String(raw || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || cleaned === "-" || cleaned.toLowerCase() === "unknown") return null;
  return cleaned;
}

export function pilotOverrideKey(esn: string, tripId: number): string {
  return `${esn}|${tripId}`;
}

export async function loadPilotOverrides(
  db: D1Database,
  esns?: string[]
): Promise<Map<string, string>> {
  await ensureV2TrackTables(db);
  const map = new Map<string, string>();
  try {
    let results: Array<{ esn: string; v2_trip_id: number; pilot_name: string }> = [];
    if (esns && esns.length > 0) {
      const uniqueEsns = Array.from(new Set(esns.filter(Boolean)));
      if (uniqueEsns.length === 0) return map;
      const placeholders = uniqueEsns.map(() => "?").join(", ");
      const res = await db
        .prepare(
          `SELECT esn, v2_trip_id, pilot_name
           FROM v2track_pilot_overrides
           WHERE esn IN (${placeholders})`
        )
        .bind(...uniqueEsns)
        .all<{ esn: string; v2_trip_id: number; pilot_name: string }>();
      results = res.results || [];
    } else {
      const res = await db
        .prepare("SELECT esn, v2_trip_id, pilot_name FROM v2track_pilot_overrides")
        .all<{ esn: string; v2_trip_id: number; pilot_name: string }>();
      results = res.results || [];
    }
    for (const r of results) {
      const name = cleanPilotName(r.pilot_name);
      if (name && r.esn && Number.isFinite(Number(r.v2_trip_id))) {
        map.set(pilotOverrideKey(r.esn, Number(r.v2_trip_id)), name);
      }
    }
  } catch {
    // Non-fatal if table is unavailable
  }
  return map;
}

export async function savePilotOverride(
  db: D1Database,
  params: {
    esn: string;
    tripId: number;
    aircraft?: string | null;
    pilotName: string | null;
    updatedBy?: string | null;
  }
): Promise<{ cleared: boolean; pilotName: string | null }> {
  await ensureV2TrackTables(db);
  const esn = String(params.esn || "").trim();
  const tripId = Number(params.tripId);
  if (!esn || !Number.isInteger(tripId) || tripId <= 0) {
    throw new Error("Valid ESN and positive trip ID are required");
  }
  const key = pilotOverrideKey(esn, tripId);
  const cleaned = cleanPilotName(params.pilotName);
  if (!cleaned) {
    await db
      .prepare("DELETE FROM v2track_pilot_overrides WHERE override_key = ?")
      .bind(key)
      .run();
    return { cleared: true, pilotName: null };
  }
  const nowIso = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO v2track_pilot_overrides (
         override_key, esn, v2_trip_id, aircraft, pilot_name, updated_by, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(override_key) DO UPDATE SET
         aircraft = COALESCE(excluded.aircraft, v2track_pilot_overrides.aircraft),
         pilot_name = excluded.pilot_name,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    )
    .bind(
      key,
      esn,
      tripId,
      params.aircraft ? String(params.aircraft).trim() : null,
      cleaned,
      params.updatedBy || null,
      nowIso
    )
    .run();
  return { cleared: false, pilotName: cleaned };
}

export interface FlightLegSummary {
  nptDate: string;
  aircraft: TargetAircraftReg;
  esn: string;
  tripId: number;
  pilot: string;
  pilotOverridden?: boolean;
  rawPilots?: string[];
  takeoffMs: number;
  landingMs: number;
  takeoffNpt: string;
  landingNpt: string;
  durationMs: number;
  durationText: string;
  decimalHours: string;
  method: "takeoff_landing_events" | "speed_threshold";
}

export interface AircraftDailySummary {
  aircraft: TargetAircraftReg;
  totalMs: number;
  totalMinutes: number;
  hhmmText: string;
  decimalHours: string;
  flightCount: number;
  pointsCount: number;
  methodUsed: "takeoff_landing_events" | "speed_threshold" | "none";
  rawUnitIds: string[];
  legs: FlightLegSummary[];
}

export interface PilotDailySummary {
  pilot: string;
  totalMs: number;
  totalMinutes: number;
  hhmmText: string;
  decimalHours: string;
  flightCount: number;
  byAircraft: Record<TargetAircraftReg, { totalMs: number; hhmmText: string; decimalHours: string }>;
}

export interface EventDiagnosticEntry {
  aircraft: TargetAircraftReg;
  eventCode: number | null;
  rpt: string | null;
  count: number;
  minSpdKt: number | null;
  maxSpdKt: number | null;
}

export interface DailyFlightReportData {
  nptDate: string;
  startIso: string;
  endIso: string;
  generatedAtIso: string;
  totalFleetMs: number;
  totalFleetHhmm: string;
  totalFleetDecimalHours: string;
  aircraft: AircraftDailySummary[];
  pilots: PilotDailySummary[];
  eventsObserved: EventDiagnosticEntry[];
}

function buildPilotSummaries(
  pilotMap: Map<
    string,
    {
      totalMs: number;
      flightCount: number;
      byAircraftMs: Record<TargetAircraftReg, number>;
    }
  >
): PilotDailySummary[] {
  return Array.from(pilotMap.entries())
    .map(([pilot, data]) => {
      const totalFmt = formatDurationParts(data.totalMs);
      const byAircraft = createAircraftRecord(() => ({
        totalMs: 0,
        hhmmText: "0h 00m",
        decimalHours: "0.00",
      }));
      for (const reg of TARGET_AIRCRAFT) {
        const ms = data.byAircraftMs[reg] || 0;
        const fmt = formatDurationParts(ms);
        byAircraft[reg] = {
          totalMs: ms,
          hhmmText: fmt.hhmmText,
          decimalHours: fmt.decimalHours,
        };
      }
      return {
        pilot,
        totalMs: data.totalMs,
        totalMinutes: totalFmt.minutes,
        hhmmText: totalFmt.hhmmText,
        decimalHours: totalFmt.decimalHours,
        flightCount: data.flightCount,
        byAircraft,
      };
    })
    .sort((a, b) => b.totalMs - a.totalMs || a.pilot.localeCompare(b.pilot));
}

/**
 * Computes flying-only hours (excluding engine-start & ground idle) for 9N-AMT, 9N-AML, and 9N-AJJ
 * from an array of v2track position rows.
 */
export function computeDailyFlightSummary(
  rows: PositionRow[],
  nptDate: string,
  pilotOverrides?: Map<string, string>
): DailyFlightReportData {
  const bounds = getNptDayUtcBounds(nptDate);

  // Group positions by target aircraft -> ESN
  const byAircraftEsn = new Map<TargetAircraftReg, Map<string, PositionRow[]>>();
  const rawUnitsByAircraft = new Map<TargetAircraftReg, Set<string>>();
  const diagMap = new Map<string, EventDiagnosticEntry>();

  for (const reg of TARGET_AIRCRAFT) {
    byAircraftEsn.set(reg, new Map());
    rawUnitsByAircraft.set(reg, new Set());
  }

  for (const r of rows) {
    const tMs = Date.parse(r.pos_time);
    if (!Number.isFinite(tMs) || tMs < bounds.startMs || tMs >= bounds.endMs) continue;

    const reg = classifyAircraftRegistration(r.unit_id);
    if (!reg) continue;

    rawUnitsByAircraft.get(reg)!.add(r.unit_id);
    const esnMap = byAircraftEsn.get(reg)!;
    if (!esnMap.has(r.esn)) esnMap.set(r.esn, []);
    esnMap.get(r.esn)!.push(r);

    // Collect telemetry event diagnostics
    const diagKey = `${reg}|${r.v2_event_code ?? "null"}|${r.rpt ?? ""}`;
    const spd = r.spd !== null && Number.isFinite(Number(r.spd)) ? Number(r.spd) : null;
    const existingDiag = diagMap.get(diagKey);
    if (!existingDiag) {
      diagMap.set(diagKey, {
        aircraft: reg,
        eventCode: r.v2_event_code,
        rpt: r.rpt,
        count: 1,
        minSpdKt: spd,
        maxSpdKt: spd,
      });
    } else {
      existingDiag.count += 1;
      if (spd !== null) {
        existingDiag.minSpdKt =
          existingDiag.minSpdKt === null ? spd : Math.min(existingDiag.minSpdKt, spd);
        existingDiag.maxSpdKt =
          existingDiag.maxSpdKt === null ? spd : Math.max(existingDiag.maxSpdKt, spd);
      }
    }
  }

  const aircraftSummaries: AircraftDailySummary[] = [];
  const allLegs: FlightLegSummary[] = [];

  for (const reg of TARGET_AIRCRAFT) {
    const esnMap = byAircraftEsn.get(reg)!;
    const acLegs: FlightLegSummary[] = [];
    let acPoints = 0;

    for (const [esn, pts] of esnMap.entries()) {
      acPoints += pts.length;
      // Sort strictly chronologically
      pts.sort((a, b) => {
        const ta = Date.parse(a.pos_time);
        const tb = Date.parse(b.pos_time);
        if (ta !== tb) return ta - tb;
        return (a.v2_sequence || 0) - (b.v2_sequence || 0);
      });

      // Map pilot names by tripId — keep the latest non-null name per trip so mid-trip/takeoff pilot switches win
      const tripPilotMap = new Map<number, string>();
      const tripRawPilotsMap = new Map<number, Set<string>>();
      for (const p of pts) {
        const name = cleanPilotName(p.v2_pilot_name);
        if (name && p.v2_trip_id) {
          tripPilotMap.set(p.v2_trip_id, name);
          let set = tripRawPilotsMap.get(p.v2_trip_id);
          if (!set) {
            set = new Set<string>();
            tripRawPilotsMap.set(p.v2_trip_id, set);
          }
          set.add(name);
        }
      }

      // Check if explicit Takeoff and Landing events exist in `rpt` or `v2_event_code` for this ESN
      let hasTakeoffEvent = false;
      let hasLandingEvent = false;
      for (const p of pts) {
        const kind = classifyRptEvent(p.rpt, p.v2_event_code);
        if (kind === "takeoff") hasTakeoffEvent = true;
        if (kind === "landing") hasLandingEvent = true;
      }
      const useEvents = hasTakeoffEvent && hasLandingEvent;
      const method: "takeoff_landing_events" | "speed_threshold" = useEvents
        ? "takeoff_landing_events"
        : "speed_threshold";

      let inAir = false;
      let legStartMs = 0;
      let legTripId = 0;
      let legPilot: string | null = null;
      let legRawPilots = new Set<string>();
      let lastKnownPilot: string | null = null;
      let lastAirPointMs = 0;
      let prevPointMs = 0;
      let prevTripId = 0;

      const closeLeg = (endMs: number) => {
        if (!inAir) return;
        const durationMs = endMs - legStartMs;
        if (durationMs >= MIN_LEG_DURATION_MS) {
          const overridePilot =
            legTripId > 0 && pilotOverrides
              ? pilotOverrides.get(pilotOverrideKey(esn, legTripId)) || null
              : null;
          const resolvedPilot =
            overridePilot ||
            legPilot ||
            (legTripId ? tripPilotMap.get(legTripId) : null) ||
            lastKnownPilot ||
            "Unassigned";
          const rawSet = new Set<string>(legRawPilots);
          const tripSet = legTripId ? tripRawPilotsMap.get(legTripId) : undefined;
          if (tripSet) {
            for (const n of tripSet) rawSet.add(n);
          }
          const rawPilots = Array.from(rawSet);
          const fmt = formatDurationParts(durationMs);
          acLegs.push({
            nptDate: bounds.nptDate,
            aircraft: reg,
            esn,
            tripId: legTripId,
            pilot: resolvedPilot,
            ...(overridePilot ? { pilotOverridden: true } : {}),
            ...(rawPilots.length > 0 ? { rawPilots } : {}),
            takeoffMs: legStartMs,
            landingMs: endMs,
            takeoffNpt: formatNptTime(legStartMs),
            landingNpt: formatNptTime(endMs),
            durationMs,
            durationText: fmt.hhmmText,
            decimalHours: fmt.decimalHours,
            method,
          });
        }
        inAir = false;
        legStartMs = 0;
        legPilot = null;
        legRawPilots = new Set<string>();
      };

      const maxGap = useEvents ? MAX_EVENT_GAP_MS : MAX_SEGMENT_GAP_MS;

      for (const p of pts) {
        const tMs = Date.parse(p.pos_time);
        const pointPilot = cleanPilotName(p.v2_pilot_name);
        if (pointPilot) lastKnownPilot = pointPilot;

        const kind = classifyRptEvent(p.rpt, p.v2_event_code);
        const spd = p.spd !== null && Number.isFinite(Number(p.spd)) ? Number(p.spd) : null;

        // If an open leg crossed a long telemetry gap or trip ID changed, close at last known airborne point
        if (
          inAir &&
          ((prevPointMs > 0 && tMs - prevPointMs > maxGap) ||
            (p.v2_trip_id !== prevTripId && prevTripId !== 0))
        ) {
          closeLeg(lastAirPointMs || prevPointMs);
        }

        if (useEvents) {
          if (kind === "takeoff" && !inAir) {
            inAir = true;
            legStartMs = tMs;
            legTripId = p.v2_trip_id;
            legPilot = pointPilot;
            legRawPilots = new Set<string>(pointPilot ? [pointPilot] : []);
            lastAirPointMs = tMs;
          } else if (
            inAir &&
            (kind === "landing" || kind === "engine_stop" || kind === "engine_start")
          ) {
            if (pointPilot && kind !== "engine_start") {
              legPilot = pointPilot;
              legRawPilots.add(pointPilot);
            }
            // Engine start shouldn't happen while airborne unless landing was missed
            closeLeg(kind === "engine_start" ? lastAirPointMs || prevPointMs : tMs);
          } else if (inAir) {
            if (pointPilot) {
              legPilot = pointPilot;
              legRawPilots.add(pointPilot);
            }
            lastAirPointMs = tMs;
          }
        } else {
          // Speed-threshold detection (explicitly ignores engine_start / ground idle)
          if (kind === "engine_stop") {
            if (inAir) {
              if (pointPilot) {
                legPilot = pointPilot;
                legRawPilots.add(pointPilot);
              }
              closeLeg(tMs);
            }
          } else if (!inAir) {
            if (spd !== null && spd > TAKEOFF_SPEED_KT && kind !== "engine_start" && kind !== "landing") {
              inAir = true;
              legStartMs = tMs;
              legTripId = p.v2_trip_id;
              legPilot = pointPilot;
              legRawPilots = new Set<string>(pointPilot ? [pointPilot] : []);
              lastAirPointMs = tMs;
            }
          } else {
            if (pointPilot) {
              legPilot = pointPilot;
              legRawPilots.add(pointPilot);
            }
            if (kind === "landing" || (spd !== null && spd <= LANDING_SPEED_KT)) {
              closeLeg(tMs);
            } else {
              lastAirPointMs = tMs;
            }
          }
        }

        prevPointMs = tMs;
        prevTripId = p.v2_trip_id;
      }

      if (inAir) {
        closeLeg(lastAirPointMs || prevPointMs);
      }
    }

    acLegs.sort((a, b) => a.takeoffMs - b.takeoffMs);
    const acTotalMs = acLegs.reduce((sum, l) => sum + l.durationMs, 0);
    const acFmt = formatDurationParts(acTotalMs);

    let methodUsed: "takeoff_landing_events" | "speed_threshold" | "none" = "none";
    if (acLegs.some((l) => l.method === "takeoff_landing_events")) {
      methodUsed = "takeoff_landing_events";
    } else if (acLegs.length > 0) {
      methodUsed = "speed_threshold";
    }

    aircraftSummaries.push({
      aircraft: reg,
      totalMs: acTotalMs,
      totalMinutes: acFmt.minutes,
      hhmmText: acFmt.hhmmText,
      decimalHours: acFmt.decimalHours,
      flightCount: acLegs.length,
      pointsCount: acPoints,
      methodUsed,
      rawUnitIds: Array.from(rawUnitsByAircraft.get(reg) || []),
      legs: acLegs,
    });

    allLegs.push(...acLegs);
  }

  const pilotMap = new Map<
    string,
    {
      totalMs: number;
      flightCount: number;
      byAircraftMs: Record<TargetAircraftReg, number>;
    }
  >();

  for (const leg of allLegs) {
    let entry = pilotMap.get(leg.pilot);
    if (!entry) {
      entry = {
        totalMs: 0,
        flightCount: 0,
        byAircraftMs: createAircraftRecord(() => 0),
      };
      pilotMap.set(leg.pilot, entry);
    }
    entry.totalMs += leg.durationMs;
    entry.flightCount += 1;
    entry.byAircraftMs[leg.aircraft] += leg.durationMs;
  }

  const pilots = buildPilotSummaries(pilotMap);

  const totalFleetMs = aircraftSummaries.reduce((sum, a) => sum + a.totalMs, 0);
  const fleetFmt = formatDurationParts(totalFleetMs);

  return {
    nptDate: bounds.nptDate,
    startIso: bounds.startIso,
    endIso: bounds.endIso,
    generatedAtIso: new Date().toISOString(),
    totalFleetMs,
    totalFleetHhmm: fleetFmt.hhmmText,
    totalFleetDecimalHours: fleetFmt.decimalHours,
    aircraft: aircraftSummaries,
    pilots,
    eventsObserved: Array.from(diagMap.values()).sort((a, b) => b.count - a.count),
  };
}

export interface DailyBreakdownEntry {
  nptDate: string;
  totalMs: number;
  hhmmText: string;
  decimalHours: string;
  flightCount: number;
  source: "telemetry" | "google_drive" | "cached_summary";
  byAircraft: Record<
    TargetAircraftReg,
    { totalMs: number; hhmmText: string; decimalHours: string; flightCount: number }
  >;
}

export interface RangeFlightReportData extends DailyFlightReportData {
  startDate: string;
  endDate: string;
  daysCount: number;
  dailyBreakdown: DailyBreakdownEntry[];
  retention: {
    activeCutoffDate: string;
    nextPurgeDate: string;
  };
}

function extractDaySummaryFromArchive(
  archive: RangeFlightReportData,
  nptDate: string
): DailyFlightReportData {
  const bounds = getNptDayUtcBounds(nptDate);
  const pilotMap = new Map<
    string,
    {
      totalMs: number;
      flightCount: number;
      byAircraftMs: Record<TargetAircraftReg, number>;
    }
  >();

  const aircraftSummaries: AircraftDailySummary[] = TARGET_AIRCRAFT.map((reg) => {
    const srcAc = (archive.aircraft || []).find((a) => a.aircraft === reg);
    const dayLegs = (srcAc?.legs || [])
      .filter((leg) => (leg.nptDate || "") === nptDate)
      .sort((a, b) => a.takeoffMs - b.takeoffMs);

    for (const leg of dayLegs) {
      let entry = pilotMap.get(leg.pilot);
      if (!entry) {
        entry = { totalMs: 0, flightCount: 0, byAircraftMs: createAircraftRecord(() => 0) };
        pilotMap.set(leg.pilot, entry);
      }
      entry.totalMs += leg.durationMs || 0;
      entry.flightCount += 1;
      entry.byAircraftMs[reg] += leg.durationMs || 0;
    }

    const totalMs = dayLegs.reduce((sum, l) => sum + (l.durationMs || 0), 0);
    const fmt = formatDurationParts(totalMs);
    let methodUsed: "takeoff_landing_events" | "speed_threshold" | "none" = "none";
    if (dayLegs.some((l) => l.method === "takeoff_landing_events")) {
      methodUsed = "takeoff_landing_events";
    } else if (dayLegs.length > 0) {
      methodUsed = "speed_threshold";
    }

    return {
      aircraft: reg,
      totalMs,
      totalMinutes: fmt.minutes,
      hhmmText: fmt.hhmmText,
      decimalHours: fmt.decimalHours,
      flightCount: dayLegs.length,
      pointsCount: 0,
      methodUsed,
      rawUnitIds: srcAc?.rawUnitIds || [],
      legs: dayLegs,
    };
  });

  const pilots = buildPilotSummaries(pilotMap);
  const totalFleetMs = aircraftSummaries.reduce((sum, a) => sum + a.totalMs, 0);
  const fleetFmt = formatDurationParts(totalFleetMs);

  return {
    nptDate,
    startIso: bounds.startIso,
    endIso: bounds.endIso,
    generatedAtIso: archive.generatedAtIso || new Date().toISOString(),
    totalFleetMs,
    totalFleetHhmm: fleetFmt.hhmmText,
    totalFleetDecimalHours: fleetFmt.decimalHours,
    aircraft: aircraftSummaries,
    pilots,
    eventsObserved: [],
  };
}

/**
 * Loads and aggregates flying hours across any NPT date range [startDate .. endDate]
 * day-by-day, reading live D1 telemetry first and transparently falling back to
 * archived Google Drive month files for older purged months.
 */
export async function loadFlightSummaryForRange(
  db: D1Database,
  startDate: string,
  endDate: string,
  options?: {
    allowCachedSummaryFallback?: boolean;
    loadMonthFromDrive?: (monthYm: string) => Promise<RangeFlightReportData | null>;
  }
): Promise<RangeFlightReportData> {
  const dates = enumerateNptDates(startDate, endDate, 366);
  const startBounds = getNptDayUtcBounds(dates[0]);
  const endBounds = getNptDayUtcBounds(dates[dates.length - 1]);
  const retention = getNptRetentionInfo();

  const acTotalMs = createAircraftRecord(() => 0);
  const acFlightCount = createAircraftRecord(() => 0);
  const acPointsCount = createAircraftRecord(() => 0);
  const acUnits = createAircraftRecord(() => new Set<string>());
  const acMethods = createAircraftRecord(() => new Set<string>());
  const acLegsMap = createAircraftRecord(() => [] as FlightLegSummary[]);

  const pilotAgg = new Map<
    string,
    {
      totalMs: number;
      flightCount: number;
      byAircraftMs: Record<TargetAircraftReg, number>;
    }
  >();
  const diagAgg = new Map<string, EventDiagnosticEntry>();
  const dailyBreakdown: DailyBreakdownEntry[] = [];

  // Pre-check once per month whether D1 has any telemetry rows in that month
  const monthsNeeded = Array.from(new Set(dates.map((d) => d.slice(0, 7))));
  const monthHasD1Rows = new Map<string, boolean>();
  const driveArchiveCache = new Map<string, RangeFlightReportData | null>();

  await Promise.all(
    monthsNeeded.map(async (ym) => {
      const yr = Number(ym.slice(0, 4));
      const mo = Number(ym.slice(5, 7));
      const lastDay = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
      const mStart = getNptDayUtcBounds(`${ym}-01`).startIso;
      const mEnd = getNptDayUtcBounds(`${ym}-${String(lastDay).padStart(2, "0")}`).endIso;
      const hit = await db
        .prepare("SELECT 1 FROM v2track_positions WHERE pos_time >= ? AND pos_time < ? LIMIT 1")
        .bind(mStart, mEnd)
        .first();
      monthHasD1Rows.set(ym, Boolean(hit));
    })
  );

  const getDriveArchive = async (ym: string): Promise<RangeFlightReportData | null> => {
    if (driveArchiveCache.has(ym)) return driveArchiveCache.get(ym) ?? null;
    if (!options?.loadMonthFromDrive) {
      driveArchiveCache.set(ym, null);
      return null;
    }
    const loaded = await options.loadMonthFromDrive(ym);
    driveArchiveCache.set(ym, loaded);
    return loaded;
  };

  const pilotOverrides = await loadPilotOverrides(db);

  for (const d of dates) {
    const ym = d.slice(0, 7);
    let dayRows: PositionRow[] = [];

    if (monthHasD1Rows.get(ym)) {
      const bounds = getNptDayUtcBounds(d);
      const { results } = await db
        .prepare(
          `SELECT esn, unit_id, v2_trip_id, v2_sequence, pos_time,
                  spd, rpt, v2_event_code, v2_pilot_name
           FROM v2track_positions
           WHERE pos_time >= ? AND pos_time < ?
           ORDER BY esn ASC, pos_time ASC, v2_sequence ASC`
        )
        .bind(bounds.startIso, bounds.endIso)
        .all<PositionRow>();
      dayRows = results || [];
    }

    let dayReport = computeDailyFlightSummary(dayRows, d, pilotOverrides);
    let source: "telemetry" | "google_drive" | "cached_summary" = "telemetry";

    if (dayRows.length === 0) {
      const driveArchive = await getDriveArchive(ym);
      if (driveArchive) {
        dayReport = extractDaySummaryFromArchive(driveArchive, d);
        source = "google_drive";
      } else if (options?.allowCachedSummaryFallback) {
        const cached = await db
          .prepare("SELECT summary_json FROM daily_flight_reports WHERE report_date = ?")
          .bind(d)
          .first<{ summary_json: string }>();
        if (cached?.summary_json) {
          try {
            dayReport = JSON.parse(cached.summary_json) as DailyFlightReportData;
            source = "cached_summary";
          } catch {
            // Keep empty dayReport if cached JSON is unreadable
          }
        }
      }
    }

    let dayFlights = 0;
    const dayByAc = createAircraftRecord(() => ({
      totalMs: 0,
      hhmmText: "0h 00m",
      decimalHours: "0.00",
      flightCount: 0,
    }));

    for (const ac of dayReport.aircraft || []) {
      const reg = ac.aircraft;
      if (!(reg in acTotalMs)) continue;
      acTotalMs[reg] += ac.totalMs || 0;
      acFlightCount[reg] += ac.flightCount || 0;
      acPointsCount[reg] += ac.pointsCount || 0;
      for (const u of ac.rawUnitIds || []) acUnits[reg].add(u);
      if (ac.methodUsed && ac.methodUsed !== "none") acMethods[reg].add(ac.methodUsed);
      for (const leg of ac.legs || []) {
        acLegsMap[reg].push({ ...leg, nptDate: leg.nptDate || d });
      }
      dayFlights += ac.flightCount || 0;
      const acFmt = formatDurationParts(ac.totalMs || 0);
      dayByAc[reg] = {
        totalMs: ac.totalMs || 0,
        hhmmText: acFmt.hhmmText,
        decimalHours: acFmt.decimalHours,
        flightCount: ac.flightCount || 0,
      };
    }

    for (const p of dayReport.pilots || []) {
      let entry = pilotAgg.get(p.pilot);
      if (!entry) {
        entry = {
          totalMs: 0,
          flightCount: 0,
          byAircraftMs: createAircraftRecord(() => 0),
        };
        pilotAgg.set(p.pilot, entry);
      }
      entry.totalMs += p.totalMs || 0;
      entry.flightCount += p.flightCount || 0;
      for (const reg of TARGET_AIRCRAFT) {
        entry.byAircraftMs[reg] += p.byAircraft?.[reg]?.totalMs || 0;
      }
    }

    for (const ev of dayReport.eventsObserved || []) {
      const key = `${ev.aircraft}|${ev.eventCode ?? "null"}|${ev.rpt ?? ""}`;
      const existing = diagAgg.get(key);
      if (!existing) {
        diagAgg.set(key, { ...ev });
      } else {
        existing.count += ev.count || 0;
        if (ev.minSpdKt !== null) {
          existing.minSpdKt =
            existing.minSpdKt === null ? ev.minSpdKt : Math.min(existing.minSpdKt, ev.minSpdKt);
        }
        if (ev.maxSpdKt !== null) {
          existing.maxSpdKt =
            existing.maxSpdKt === null ? ev.maxSpdKt : Math.max(existing.maxSpdKt, ev.maxSpdKt);
        }
      }
    }

    const dayFmt = formatDurationParts(dayReport.totalFleetMs || 0);
    dailyBreakdown.push({
      nptDate: d,
      totalMs: dayReport.totalFleetMs || 0,
      hhmmText: dayFmt.hhmmText,
      decimalHours: dayFmt.decimalHours,
      flightCount: dayFlights,
      source,
      byAircraft: dayByAc,
    });
  }

  const aircraftSummaries: AircraftDailySummary[] = TARGET_AIRCRAFT.map((reg) => {
    const ms = acTotalMs[reg];
    const fmt = formatDurationParts(ms);
    let methodUsed: "takeoff_landing_events" | "speed_threshold" | "none" = "none";
    if (acMethods[reg].has("takeoff_landing_events")) {
      methodUsed = "takeoff_landing_events";
    } else if (acMethods[reg].has("speed_threshold")) {
      methodUsed = "speed_threshold";
    }
    return {
      aircraft: reg,
      totalMs: ms,
      totalMinutes: fmt.minutes,
      hhmmText: fmt.hhmmText,
      decimalHours: fmt.decimalHours,
      flightCount: acFlightCount[reg],
      pointsCount: acPointsCount[reg],
      methodUsed,
      rawUnitIds: Array.from(acUnits[reg]),
      legs: acLegsMap[reg].sort((a, b) => a.takeoffMs - b.takeoffMs),
    };
  });

  const pilots = buildPilotSummaries(pilotAgg);

  const totalFleetMs = aircraftSummaries.reduce((sum, a) => sum + a.totalMs, 0);
  const fleetFmt = formatDurationParts(totalFleetMs);
  const rangeLabel = dates.length === 1 ? dates[0] : `${dates[0]} to ${dates[dates.length - 1]}`;

  return {
    nptDate: rangeLabel,
    startDate: dates[0],
    endDate: dates[dates.length - 1],
    daysCount: dates.length,
    startIso: startBounds.startIso,
    endIso: endBounds.endIso,
    generatedAtIso: new Date().toISOString(),
    totalFleetMs,
    totalFleetHhmm: fleetFmt.hhmmText,
    totalFleetDecimalHours: fleetFmt.decimalHours,
    aircraft: aircraftSummaries,
    pilots,
    eventsObserved: Array.from(diagAgg.values()).sort((a, b) => b.count - a.count),
    dailyBreakdown,
    retention: {
      activeCutoffDate: retention.activeCutoffDate,
      nextPurgeDate: retention.nextPurgeDate,
    },
  };
}

export const GROUND_RUN_ALERT_DAYS = 5;
export const GROUND_RUN_TARGET_DAY = 7;

export interface AircraftGroundRunStatus {
  aircraft: TargetAircraftReg;
  tracked: boolean;
  lastStartedAt: string | null;
  lastStartedNpt: string | null;
  lastStartedTimeNpt: string | null;
  lastEventNote: string | null;
  daysSinceStart: number | null;
  dueDay7Npt: string | null;
  needsAlert: boolean;
}

export interface LatestAircraftRow extends PositionRow {
  last_pilot_name: string | null;
  last_pilot_trip_id: number | null;
}

export async function reconcileLatestPilots(
  db: D1Database,
  esns?: string[],
  existingRows?: LatestAircraftRow[]
): Promise<void> {
  let rows = existingRows;
  if (!rows) {
    if (esns && esns.length > 0) {
      const placeholders = esns.map(() => "?").join(", ");
      const res = await db
        .prepare(`SELECT * FROM v2track_latest WHERE esn IN (${placeholders})`)
        .bind(...esns)
        .all<LatestAircraftRow>();
      rows = res.results || [];
    } else {
      const res = await db
        .prepare("SELECT * FROM v2track_latest")
        .all<LatestAircraftRow>();
      rows = res.results || [];
    }
  }

  if (rows.length === 0) return;

  const updates: D1PreparedStatement[] = [];
  const nowIso = new Date().toISOString();

  for (const row of rows) {
    // Uses idx_v2track_unit_time (esn, pos_time DESC) — 1 tiny indexed lookup per aircraft.
    const latestPilot = await db
      .prepare(
        `SELECT v2_trip_id, v2_pilot_name
         FROM v2track_positions
         WHERE esn = ? AND v2_pilot_name IS NOT NULL AND v2_pilot_name != ''
         ORDER BY pos_time DESC, data_ctr_time DESC, v2_sequence DESC
         LIMIT 1`
      )
      .bind(row.esn)
      .first<{ v2_trip_id: number; v2_pilot_name: string }>();

    const nextLastPilot = cleanPilotName(latestPilot?.v2_pilot_name);
    const nextLastTripId = latestPilot ? latestPilot.v2_trip_id : null;
    const nextCurrentPilot =
      nextLastPilot && nextLastTripId === row.v2_trip_id ? nextLastPilot : null;

    if (
      row.v2_pilot_name !== nextCurrentPilot ||
      row.last_pilot_name !== nextLastPilot ||
      row.last_pilot_trip_id !== nextLastTripId
    ) {
      row.v2_pilot_name = nextCurrentPilot;
      row.last_pilot_name = nextLastPilot;
      row.last_pilot_trip_id = nextLastTripId;
      updates.push(
        db
          .prepare(
            `UPDATE v2track_latest
             SET v2_pilot_name = ?, last_pilot_name = ?, last_pilot_trip_id = ?, updated_at = ?
             WHERE esn = ?`
          )
          .bind(nextCurrentPilot, nextLastPilot, nextLastTripId, nowIso, row.esn)
      );
    }
  }

  if (updates.length > 0) {
    await db.batch(updates);
  }
}

/**
 * Returns the latest known position per ESN from the tiny v2track_latest table,
 * reconciling each aircraft's pilot from v2track_positions so stale/overwritten
 * pilot names never linger (even on parked aircraft).
 */
export async function getLatestAircraftPositions(
  db: D1Database
): Promise<LatestAircraftRow[]> {
  await ensureV2TrackTables(db);

  const { results: cached } = await db
    .prepare("SELECT * FROM v2track_latest ORDER BY pos_time DESC")
    .all<LatestAircraftRow>();

  if (cached && cached.length > 0) {
    await reconcileLatestPilots(db, undefined, cached);
    return cached;
  }

  // One-time seed using bounded recent window (idx_v2track_pos_time) + per-ESN LIMIT 1 (idx_v2track_unit_time)
  const cutoffIso = new Date(Date.now() - 35 * 24 * 60 * 60 * 1000).toISOString();
  const { results: esnRows } = await db
    .prepare("SELECT DISTINCT esn FROM v2track_positions WHERE pos_time >= ?")
    .bind(cutoffIso)
    .all<{ esn: string }>();

  const nowIso = new Date().toISOString();
  const seedStmts: D1PreparedStatement[] = [];
  for (const er of esnRows || []) {
    const pos = await db
      .prepare(
        "SELECT * FROM v2track_positions WHERE esn = ? ORDER BY pos_time DESC LIMIT 1"
      )
      .bind(er.esn)
      .first<PositionRow>();
    if (!pos) continue;

    const pilot = await db
      .prepare(
        `SELECT v2_trip_id, v2_pilot_name
         FROM v2track_positions
         WHERE esn = ? AND v2_pilot_name IS NOT NULL AND v2_pilot_name != ''
         ORDER BY pos_time DESC
         LIMIT 1`
      )
      .bind(er.esn)
      .first<{ v2_trip_id: number; v2_pilot_name: string }>();

    seedStmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO v2track_latest (
             esn, unit_id, v2_trip_id, v2_sequence, pos_time, data_ctr_time,
             lat, lng, alt, spd, cog, rpt, src, fix,
             v2_event_code, v2_tx_method, v2_near_name, v2_near_distance,
             v2_near_bearing, v2_dist_travelled, v2_pilot_name,
             last_pilot_name, last_pilot_trip_id, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          pos.esn,
          pos.unit_id,
          pos.v2_trip_id,
          pos.v2_sequence,
          pos.pos_time,
          pos.data_ctr_time,
          pos.lat,
          pos.lng,
          pos.alt,
          pos.spd,
          pos.cog,
          pos.rpt,
          pos.src,
          pos.fix,
          pos.v2_event_code,
          pos.v2_tx_method,
          pos.v2_near_name,
          pos.v2_near_distance,
          pos.v2_near_bearing,
          pos.v2_dist_travelled,
          pos.v2_pilot_name,
          pilot?.v2_pilot_name || pos.v2_pilot_name || null,
          pilot?.v2_trip_id ?? (pos.v2_pilot_name ? pos.v2_trip_id : null),
          nowIso
        )
    );
  }

  if (seedStmts.length > 0) {
    await db.batch(seedStmts);
    const { results: seeded } = await db
      .prepare("SELECT * FROM v2track_latest ORDER BY pos_time DESC")
      .all<LatestAircraftRow>();
    return seeded || [];
  }

  return [];
}

type TrailPoint = [number, number, string]; // [lng, lat, pos_time]

function parseTrailPoints(raw: string | null | undefined): TrailPoint[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: TrailPoint[] = [];
    for (const item of parsed) {
      if (
        Array.isArray(item) &&
        item.length >= 3 &&
        Number.isFinite(Number(item[0])) &&
        Number.isFinite(Number(item[1])) &&
        typeof item[2] === "string"
      ) {
        out.push([Number(item[0]), Number(item[1]), item[2]]);
      }
    }
    return out;
  } catch {
    return [];
  }
}

function mergeTrailPoints(
  existing: TrailPoint[],
  incoming: TrailPoint[],
  cutoffMs: number,
  maxPoints: number
): TrailPoint[] {
  const combined: { lng: number; lat: number; posTime: string; ms: number }[] = [];
  for (const pt of existing) {
    const ms = Date.parse(pt[2]);
    if (Number.isFinite(ms) && ms >= cutoffMs) {
      combined.push({ lng: pt[0], lat: pt[1], posTime: pt[2], ms });
    }
  }
  for (const pt of incoming) {
    const ms = Date.parse(pt[2]);
    if (Number.isFinite(ms) && ms >= cutoffMs) {
      combined.push({ lng: pt[0], lat: pt[1], posTime: pt[2], ms });
    }
  }
  combined.sort((a, b) => a.ms - b.ms || (a.posTime < b.posTime ? -1 : a.posTime > b.posTime ? 1 : 0));

  const deduped: TrailPoint[] = [];
  for (const item of combined) {
    const prev = deduped[deduped.length - 1];
    if (!prev || prev[0] !== item.lng || prev[1] !== item.lat) {
      deduped.push([item.lng, item.lat, item.posTime]);
    }
  }
  return deduped.length > maxPoints ? deduped.slice(-maxPoints) : deduped;
}

/**
 * Returns the last 6 hours of deduplicated [lng, lat] trails per ESN from the tiny
 * v2track_trails table (backfilling once from v2track_positions using a sentinel row).
 */
export async function getRecentAircraftTrails(
  db: D1Database,
  nowMs = Date.now()
): Promise<Record<string, [number, number][]>> {
  await ensureV2TrackTables(db);
  const cutoffMs = nowMs - TRAIL_WINDOW_MS;

  const initial = await db
    .prepare("SELECT esn, points_json FROM v2track_trails")
    .all<{ esn: string; points_json: string }>();
  let trailRows = initial.results || [];
  const hasBackfillMarker = trailRows.some((r) => r.esn === TRAIL_BACKFILL_KEY);

  if (!hasBackfillMarker) {
    // One-time backfill of the last 6 hours from v2track_positions
    const cutoffIso = new Date(cutoffMs).toISOString();
    const { results: posRows } = await db
      .prepare(
        `SELECT esn, lng, lat, pos_time
         FROM v2track_positions
         WHERE pos_time >= ?
         ORDER BY esn ASC, pos_time ASC`
      )
      .bind(cutoffIso)
      .all<{ esn: string; lng: number; lat: number; pos_time: string }>();

    const byEsn = new Map<string, TrailPoint[]>();
    for (const r of posRows || []) {
      if (!r.esn || r.esn.startsWith("__")) continue;
      const list = byEsn.get(r.esn) || [];
      list.push([r.lng, r.lat, r.pos_time]);
      byEsn.set(r.esn, list);
    }

    const updatedNow = new Date(nowMs).toISOString();
    const seedStmts: D1PreparedStatement[] = [];
    for (const [esn, pts] of byEsn.entries()) {
      const merged = mergeTrailPoints([], pts, cutoffMs, TRAIL_MAX_POINTS);
      seedStmts.push(
        db
          .prepare(
            `INSERT OR REPLACE INTO v2track_trails (esn, points_json, updated_at)
             VALUES (?, ?, ?)`
          )
          .bind(esn, JSON.stringify(merged), updatedNow)
      );
    }
    seedStmts.push(
      db
        .prepare(
          `INSERT OR REPLACE INTO v2track_trails (esn, points_json, updated_at)
           VALUES (?, '[]', ?)`
        )
        .bind(TRAIL_BACKFILL_KEY, updatedNow)
    );
    await db.batch(seedStmts);

    const refreshed = await db
      .prepare("SELECT esn, points_json FROM v2track_trails")
      .all<{ esn: string; points_json: string }>();
    trailRows = refreshed.results || [];
  }

  const trails: Record<string, [number, number][]> = {};
  for (const row of trailRows) {
    if (row.esn.startsWith("__")) continue;
    const pts = parseTrailPoints(row.points_json);
    const active: [number, number][] = [];
    for (const pt of pts) {
      const ms = Date.parse(pt[2]);
      if (!Number.isFinite(ms) || ms < cutoffMs) continue;
      const prev = active[active.length - 1];
      if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) {
        active.push([pt[0], pt[1]]);
      }
    }
    if (active.length > 0) {
      trails[row.esn] = active.length > TRAIL_MAX_POINTS ? active.slice(-TRAIL_MAX_POINTS) : active;
    }
  }
  return trails;
}

/**
 * Returns idle-day status for each fleet helicopter (backfilling once from v2track_positions
 * if needed) and flags any tracked aircraft not flown or started for more than 5 days.
 */
export async function getAircraftGroundRunStatuses(
  db: D1Database,
  nowMs = Date.now()
): Promise<{
  todayNpt: string;
  statuses: AircraftGroundRunStatus[];
  alertAircraft: AircraftGroundRunStatus[];
}> {
  await ensureV2TrackTables(db);

  const initialStates = await db
    .prepare(
      "SELECT aircraft, last_started_at, last_started_npt, last_event_note FROM aircraft_activity_state"
    )
    .all<{
      aircraft: string;
      last_started_at: string;
      last_started_npt: string;
      last_event_note: string | null;
    }>();

  let stateRows = initialStates.results || [];
  const hasBackfillMarker = stateRows.some((r) => r.aircraft === "__backfill_v2__");

  if (!hasBackfillMarker) {
    // One-time backfill from v2track_positions using partial index idx_v2track_unit_activity
    const { results: posMaxRows } = await db
      .prepare(
        `SELECT unit_id, MAX(pos_time) AS max_pos
         FROM v2track_positions
         WHERE (v2_event_code IN (1, 2, 4, 5, 11) OR spd > 5)
         GROUP BY unit_id`
      )
      .all<{ unit_id: string; max_pos: string }>();

    const nowIso = new Date(nowMs).toISOString();
    const backfillStmts: D1PreparedStatement[] = [];
    for (const row of posMaxRows || []) {
      const reg = classifyAircraftRegistration(row.unit_id);
      if (!reg || !row.max_pos) continue;
      const ms = Date.parse(row.max_pos);
      const nptDate = Number.isFinite(ms) ? getTodayNptDate(ms) : getTodayNptDate(nowMs);
      backfillStmts.push(
        db
          .prepare(
            `INSERT INTO aircraft_activity_state (aircraft, last_started_at, last_started_npt, last_event_note, updated_at)
             VALUES (?, ?, ?, 'telemetry_v2', ?)
             ON CONFLICT(aircraft) DO UPDATE SET
               last_started_at = CASE
                 WHEN aircraft_activity_state.last_event_note = 'telemetry' THEN excluded.last_started_at
                 WHEN excluded.last_started_at > aircraft_activity_state.last_started_at THEN excluded.last_started_at
                 ELSE aircraft_activity_state.last_started_at
               END,
               last_started_npt = CASE
                 WHEN aircraft_activity_state.last_event_note = 'telemetry' THEN excluded.last_started_npt
                 WHEN excluded.last_started_at > aircraft_activity_state.last_started_at THEN excluded.last_started_npt
                 ELSE aircraft_activity_state.last_started_npt
               END,
               last_event_note = CASE
                 WHEN aircraft_activity_state.last_event_note = 'telemetry' THEN 'telemetry_v2'
                 ELSE aircraft_activity_state.last_event_note
               END,
               updated_at = excluded.updated_at`
          )
          .bind(reg, row.max_pos, nptDate, nowIso)
      );
    }
    backfillStmts.push(
      db
        .prepare(
          `INSERT OR REPLACE INTO aircraft_activity_state (aircraft, last_started_at, last_started_npt, last_event_note, updated_at)
           VALUES ('__backfill_v2__', ?, ?, 'sentinel', ?)`
        )
        .bind(nowIso, getTodayNptDate(nowMs), nowIso)
    );
    await db.batch(backfillStmts);

    const refreshed = await db
      .prepare(
        "SELECT aircraft, last_started_at, last_started_npt, last_event_note FROM aircraft_activity_state"
      )
      .all<{
        aircraft: string;
        last_started_at: string;
        last_started_npt: string;
        last_event_note: string | null;
      }>();
    stateRows = refreshed.results || [];
  }

  const stateByReg = new Map<string, (typeof stateRows)[number]>();
  for (const row of stateRows) {
    if (row.aircraft.startsWith("__")) continue;
    stateByReg.set(row.aircraft, row);
  }

  const todayNpt = getTodayNptDate(nowMs);
  const todayStartMs = getNptDayUtcBounds(todayNpt).startMs;

  const statuses: AircraftGroundRunStatus[] = TARGET_AIRCRAFT.map((reg) => {
    const rec = stateByReg.get(reg);
    if (!rec || !rec.last_started_at || !rec.last_started_npt) {
      return {
        aircraft: reg,
        tracked: false,
        lastStartedAt: null,
        lastStartedNpt: null,
        lastStartedTimeNpt: null,
        lastEventNote: null,
        daysSinceStart: null,
        dueDay7Npt: null,
        needsAlert: false,
      };
    }

    const lastStartDayMs = getNptDayUtcBounds(rec.last_started_npt).startMs;
    const daysSinceStart = Math.max(
      0,
      Math.round((todayStartMs - lastStartDayMs) / (24 * 60 * 60 * 1000))
    );
    const lastMs = Date.parse(rec.last_started_at);
    const elapsedMoreThan5Days = Number.isFinite(lastMs)
      ? nowMs - lastMs > GROUND_RUN_ALERT_DAYS * 24 * 60 * 60 * 1000
      : true;
    const lastStartedTimeNpt = Number.isFinite(lastMs) ? formatNptTime(lastMs) : null;
    const dueDay7Npt = shiftNptDate(rec.last_started_npt, GROUND_RUN_TARGET_DAY);

    return {
      aircraft: reg,
      tracked: true,
      lastStartedAt: rec.last_started_at,
      lastStartedNpt: rec.last_started_npt,
      lastStartedTimeNpt,
      lastEventNote: rec.last_event_note,
      daysSinceStart,
      dueDay7Npt,
      needsAlert: daysSinceStart > GROUND_RUN_ALERT_DAYS && elapsedMoreThan5Days,
    };
  });

  const alertAircraft = statuses.filter((s) => s.needsAlert);
  return { todayNpt, statuses, alertAircraft };
}
