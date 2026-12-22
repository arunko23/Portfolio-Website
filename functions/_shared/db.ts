let appSchemaEnsured = false;

async function getTableColumns(db: D1Database, tableName: string): Promise<Set<string>> {
  const { results } = await db
    .prepare(`PRAGMA table_info(${tableName})`)
    .all<{ name: string }>();
  return new Set((results || []).map((r) => r.name));
}

async function addColumnIfMissing(
  db: D1Database,
  tableName: string,
  cols: Set<string>,
  columnName: string,
  columnDef: string
): Promise<void> {
  if (cols.has(columnName)) return;
  try {
    await db.prepare(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDef}`).run();
    cols.add(columnName);
  } catch (err) {
    // Ignore duplicate column race condition across concurrent isolates
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.toLowerCase().includes("duplicate column")) {
      throw err;
    }
  }
}

/**
 * Ensures auth, submission log, and multi-point high tension line tables/columns exist in D1.
 * Safe to call on every cold-start request against an existing live D1 database.
 */
export async function ensureAppTables(db: D1Database): Promise<void> {
  if (appSchemaEnsured) return;

  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        fleet_access INTEGER NOT NULL DEFAULT 0,
        fleet_requested INTEGER NOT NULL DEFAULT 0,
        security_question TEXT,
        security_answer_hash TEXT,
        security_answer_salt TEXT,
        reset_token TEXT,
        reset_token_expires_at TEXT,
        reset_requested INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS submission_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        submission_id INTEGER NOT NULL,
        action TEXT NOT NULL,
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
      )
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_submission_logs_sub_id
      ON submission_logs (submission_id, id ASC)
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_submissions_location_id
      ON submissions (location_id)
    `),
    db.prepare(`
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
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS auth_handoffs (
        code TEXT PRIMARY KEY,
        session_token TEXT NOT NULL,
        expires_at TEXT NOT NULL
      )
    `),
  ]);

  const userCols = await getTableColumns(db, "users");
  if (userCols.size > 0) {
    await addColumnIfMissing(db, "users", userCols, "google_sub", "TEXT");
  }

  const subCols = await getTableColumns(db, "submissions");
  if (subCols.size > 0) {
    await addColumnIfMissing(db, "submissions", subCols, "updated_at", "TEXT");
    await addColumnIfMissing(db, "submissions", subCols, "created_by_user_id", "INTEGER");
    await addColumnIfMissing(db, "submissions", subCols, "created_by_name", "TEXT");
  }

  const lineCols = await getTableColumns(db, "ht_lines");
  if (lineCols.size > 0) {
    await addColumnIfMissing(db, "ht_lines", lineCols, "points", "TEXT");
    await addColumnIfMissing(db, "ht_lines", lineCols, "created_by_user_id", "INTEGER");
    await addColumnIfMissing(db, "ht_lines", lineCols, "created_by_name", "TEXT");
  }

  appSchemaEnsured = true;
}

/**
 * Normalizes SQLite CURRENT_TIMESTAMP ("YYYY-MM-DD HH:MM:SS") and ISO timestamps
 * into explicit UTC ISO-8601 strings so browsers parse local time accurately.
 */
export function normalizeIsoTimestamp(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    return trimmed.replace(" ", "T") + "Z";
  }
  return trimmed;
}
