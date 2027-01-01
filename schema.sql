DROP TABLE IF EXISTS submission_logs;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS submissions;
DROP TABLE IF EXISTS locations;
DROP TABLE IF EXISTS risks;
DROP TABLE IF EXISTS ht_lines;

CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    google_sub TEXT,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user', -- 'authorizer' or 'user'
    fleet_access INTEGER NOT NULL DEFAULT 0,
    fleet_requested INTEGER NOT NULL DEFAULT 0,
    security_question TEXT,
    security_answer_hash TEXT,
    security_answer_salt TEXT,
    reset_token TEXT,
    reset_token_expires_at TEXT,
    reset_requested INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE ht_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    lat1 REAL NOT NULL,
    lng1 REAL NOT NULL,
    lat2 REAL NOT NULL,
    lng2 REAL NOT NULL,
    points TEXT, -- JSON array of { lat, lng } for any number of vertices
    created_by_user_id INTEGER,
    created_by_name TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE cable_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    line_group TEXT,
    coordinates TEXT NOT NULL
);

CREATE TABLE risks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE
);

CREATE TABLE locations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    description TEXT
);

CREATE TABLE submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    location_id INTEGER NOT NULL,
    pic TEXT NOT NULL,
    obstacle_risk_id INTEGER NOT NULL,
    burnout_risk_id INTEGER NOT NULL,
    animal_risk_id INTEGER NOT NULL,
    security_risk_id INTEGER NOT NULL,
    size_risk_id INTEGER NOT NULL,
    remarks TEXT,
    image_url TEXT,
    created_by_user_id INTEGER,
    created_by_name TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT,
    FOREIGN KEY (location_id) REFERENCES locations(id),
    FOREIGN KEY (obstacle_risk_id) REFERENCES risks(id),
    FOREIGN KEY (burnout_risk_id) REFERENCES risks(id),
    FOREIGN KEY (animal_risk_id) REFERENCES risks(id),
    FOREIGN KEY (security_risk_id) REFERENCES risks(id),
    FOREIGN KEY (size_risk_id) REFERENCES risks(id)
);

CREATE TABLE submission_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    submission_id INTEGER NOT NULL,
    action TEXT NOT NULL, -- 'created' or 'updated'
    sector_name TEXT NOT NULL,
    pic TEXT NOT NULL,
    obstacle_risk TEXT NOT NULL,
    burnout_risk TEXT NOT NULL,
    animal_risk TEXT NOT NULL,
    security_risk TEXT NOT NULL,
    size_risk TEXT NOT NULL,
    remarks TEXT,
    image_url TEXT,
    logged_by_user_id INTEGER,
    logged_by_name TEXT,
    logged_at TEXT NOT NULL,
    FOREIGN KEY (submission_id) REFERENCES submissions(id) ON DELETE CASCADE
);

-- Seed initial risks data
INSERT INTO risks (name) VALUES ('Low'), ('Medium'), ('High');

CREATE TABLE IF NOT EXISTS bird_strikes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT,
    location_name TEXT,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    altitude TEXT,
    bird_type TEXT,
    bird_count TEXT,
    description TEXT,
    created_by_user_id INTEGER,
    created_by_name TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS live_cameras (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    description TEXT,
    lat         REAL NOT NULL,
    lng         REAL NOT NULL,
    youtube_url TEXT NOT NULL,
    is_active   INTEGER DEFAULT 1,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS v2track_cursors (
    server_host        TEXT PRIMARY KEY,
    last_data_ctr_time TEXT,
    last_polled_at     INTEGER DEFAULT 0,
    last_error         TEXT
);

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
    created_at        DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_v2track_dedup
    ON v2track_positions (esn, v2_trip_id, v2_sequence, pos_time);

CREATE INDEX IF NOT EXISTS idx_v2track_unit_time
    ON v2track_positions (esn, pos_time DESC);

CREATE TABLE IF NOT EXISTS v2track_trails (
    esn         TEXT PRIMARY KEY,
    points_json TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS v2track_pilot_overrides (
    override_key TEXT PRIMARY KEY,
    esn          TEXT NOT NULL,
    v2_trip_id   INTEGER NOT NULL,
    aircraft     TEXT,
    pilot_name   TEXT NOT NULL,
    updated_by   TEXT,
    updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS helipads (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    name               TEXT NOT NULL,
    lat                REAL NOT NULL,
    lng                REAL NOT NULL,
    lat_dms            TEXT,
    lon_dms            TEXT,
    icao_code          TEXT,
    iata_code          TEXT,
    created_by_user_id INTEGER,
    created_by_name    TEXT,
    created_at         DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_helipads_unique
    ON helipads (name, lat, lng);

CREATE INDEX IF NOT EXISTS idx_submissions_location_id
    ON submissions (location_id);
