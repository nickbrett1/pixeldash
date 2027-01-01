// SQLite persistence for pixeldash using node:sqlite (built into Node 22, no
// native module to compile in the container).
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { SEED_SCREENS } from "./seed.js";

/**
 * @typedef {{
 *   id: number,
 *   name: string,
 *   title: string,
 *   kind: 'scr' | 'animation' | 'clock' | 'sprite',
 *   scr: string | null,
 *   animation: string | null,
 *   dwell_seconds: number,
 *   sort_order: number,
 *   enabled: number,
 *   created_at: string,
 *   updated_at: string
 * }} ScreenRow
 */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS screens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'scr',
  scr TEXT,
  animation TEXT,
  dwell_seconds INTEGER NOT NULL DEFAULT 15,
  sort_order INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS snapshots (
  source TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS history (
  day TEXT NOT NULL,
  source TEXT NOT NULL,
  key TEXT NOT NULL,
  value REAL,
  PRIMARY KEY (day, source, key)
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

/**
 * Open (creating if needed) the pixeldash database and seed the default
 * screens on a fresh database.
 * @param {string} path
 */
export function openDb(path) {
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(SCHEMA);
  seedIfEmpty(db);
  migrate(db);
  return db;
}

/**
 * In-place migrations for databases created by earlier versions.
 * The Lighthouse clock scene moved from `animation` (plain animation, no clock
 * overlay) to `clock` (pixeld clock mode with clock_style=Lighthouse).
 * @param {DatabaseSync} db
 */
export function migrate(db) {
  db.prepare(
    `UPDATE screens SET kind = 'clock'
     WHERE name = 'Lighthouse' AND kind = 'animation' AND animation = 'Lighthouse'`,
  ).run();
}

/** @param {DatabaseSync} db */
export function seedIfEmpty(db) {
  const row = db.prepare("SELECT COUNT(*) AS n FROM screens").get();
  if (!row || Number(row.n) > 0) return;
  const now = new Date().toISOString();
  const insert = db.prepare(
    `INSERT INTO screens (name, title, kind, scr, animation, dwell_seconds, sort_order, enabled, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
  );
  SEED_SCREENS.forEach((s, i) => {
    insert.run(
      s.name,
      s.title,
      s.kind,
      s.scr,
      s.animation,
      s.dwell_seconds,
      i,
      now,
      now,
    );
  });
}

/** @param {DatabaseSync} db @returns {ScreenRow[]} */
export function listScreens(db) {
  return /** @type {ScreenRow[]} */ (
    db.prepare("SELECT * FROM screens ORDER BY sort_order ASC, id ASC").all()
  );
}

/** @param {DatabaseSync} db @param {number} id @returns {ScreenRow | null} */
export function getScreen(db, id) {
  const row = db.prepare("SELECT * FROM screens WHERE id = ?").get(id);
  return row ? /** @type {ScreenRow} */ (row) : null;
}

/** @param {DatabaseSync} db @param {string} name @returns {ScreenRow | null} */
export function getScreenByName(db, name) {
  const row = db
    .prepare("SELECT * FROM screens WHERE lower(name) = lower(?)")
    .get(name);
  return row ? /** @type {ScreenRow} */ (row) : null;
}

/**
 * @param {DatabaseSync} db
 * @param {number} id
 * @param {{ title?: string, scr?: string | null, animation?: string | null, kind?: string, dwell_seconds?: number, enabled?: number | boolean }} patch
 */
export function updateScreen(db, id, patch) {
  const current = getScreen(db, id);
  if (!current) return null;
  const next = {
    title: patch.title ?? current.title,
    kind: patch.kind ?? current.kind,
    scr: patch.scr === undefined ? current.scr : patch.scr,
    animation:
      patch.animation === undefined ? current.animation : patch.animation,
    dwell_seconds: patch.dwell_seconds ?? current.dwell_seconds,
    enabled:
      patch.enabled === undefined ? current.enabled : patch.enabled ? 1 : 0,
  };
  db.prepare(
    `UPDATE screens SET title = ?, kind = ?, scr = ?, animation = ?, dwell_seconds = ?, enabled = ?, updated_at = ?
		 WHERE id = ?`,
  ).run(
    next.title,
    next.kind,
    next.scr,
    next.animation,
    next.dwell_seconds,
    next.enabled,
    new Date().toISOString(),
    id,
  );
  return getScreen(db, id);
}

/**
 * Persist a new rotation order. `ids` is the full list in display order.
 * @param {DatabaseSync} db
 * @param {number[]} ids
 */
export function reorderScreens(db, ids) {
  const now = new Date().toISOString();
  const stmt = db.prepare(
    "UPDATE screens SET sort_order = ?, updated_at = ? WHERE id = ?",
  );
  db.exec("BEGIN");
  try {
    ids.forEach((id, index) => stmt.run(index, now, id));
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return listScreens(db);
}

/** @param {DatabaseSync} db @param {string} source */
export function getSnapshot(db, source) {
  const row = db
    .prepare("SELECT source, json, fetched_at FROM snapshots WHERE source = ?")
    .get(source);
  if (!row) return null;
  return {
    source: String(row.source),
    json: String(row.json),
    fetched_at: String(row.fetched_at),
  };
}

/** @param {DatabaseSync} db @param {string} source @param {unknown} data @param {string} fetchedAt */
export function saveSnapshot(db, source, data, fetchedAt) {
  db.prepare(
    `INSERT INTO snapshots (source, json, fetched_at) VALUES (?, ?, ?)
		 ON CONFLICT(source) DO UPDATE SET json = excluded.json, fetched_at = excluded.fetched_at`,
  ).run(source, JSON.stringify(data), fetchedAt);
}

/** @param {DatabaseSync} db @param {string} day @param {string} source @param {string} key @param {number} value */
export function recordHistory(db, day, source, key, value) {
  if (!Number.isFinite(value)) return;
  db.prepare(
    `INSERT INTO history (day, source, key, value) VALUES (?, ?, ?, ?)
		 ON CONFLICT(day, source, key) DO UPDATE SET value = excluded.value`,
  ).run(day, source, key, value);
}

/** @param {DatabaseSync} db @param {string} key @returns {string | null} */
export function getSetting(db, key) {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
  return row ? String(row.value) : null;
}

/** @param {DatabaseSync} db @param {string} key @param {string} value */
export function setSetting(db, key, value) {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
		 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, new Date().toISOString());
}
