DROP TABLE IF EXISTS submissions;
DROP TABLE IF EXISTS locations;
DROP TABLE IF EXISTS risks;
DROP TABLE IF EXISTS ht_lines;

CREATE TABLE ht_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    lat1 REAL NOT NULL,
    lng1 REAL NOT NULL,
    lat2 REAL NOT NULL,
    lng2 REAL NOT NULL,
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
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (location_id) REFERENCES locations(id),
    FOREIGN KEY (obstacle_risk_id) REFERENCES risks(id),
    FOREIGN KEY (burnout_risk_id) REFERENCES risks(id),
    FOREIGN KEY (animal_risk_id) REFERENCES risks(id),
    FOREIGN KEY (security_risk_id) REFERENCES risks(id),
    FOREIGN KEY (size_risk_id) REFERENCES risks(id)
);

-- Seed initial risks data
INSERT INTO risks (name) VALUES ('Low'), ('Medium'), ('High');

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
