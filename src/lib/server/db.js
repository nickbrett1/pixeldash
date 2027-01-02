// SQLite persistence for pixeldash using node:sqlite (built into Node 22, no
// native module to compile in the container).
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { HOSTPULSE_ROWS, SEED_SCREENS, hostpulseScr } from "./seed.js";
import {
  DEFAULT_BRIGHTNESS_CONFIG,
  normalizeTime,
  validateBrightness,
} from "./brightness.js";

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

// Seed screen layouts from earlier versions. A row still holding exactly one
// of these was never customised, so migration may replace it with the current
// SEED_SCREENS layout; edited screens are left untouched.
/** @type {Record<string, string[]>} */
const LEGACY_SEED_SCR = {
  // The spend figure was white and the bar fixed blue before the pacing tone
  // coloured them.
  DeepSeek: [
    'PXS1\nname DeepSeek\nbg #0b1220\ntext 2 1 font=small color=#7dd3fc "DEEPSEEK"\ntext 2 10 font=big color=#ffffff w=48 overflow=shrink "{ds.spent|dec:2}"\nbar 2 25 48 2 value=ds.pct max=100 fill=#7dd3fc bg=#1e293b\ntext 2 27 font=tiny color=#94a3b8 "BAL {ds.balance|dec:2}"',
  ],
  Buildkite: [
    'PXS1\nname Buildkite\nbg #0b1220\ntext 2 1 font=small color=#7dd3fc "BUILDKITE"\ntext 2 10 font=big color=#6ee7b7 w=26 overflow=shrink "{bk.passed}"\ntext 27 10 font=big color=#fca5a5 w=23 overflow=shrink "{bk.failed}"\ntext 2 25 font=small color=#6ee7b7 "PASS"\ntext 27 25 font=small color=#fca5a5 "FAIL"',
  ],
  Backup: [
    'PXS1\nname Backup\nbg #0b1220\ntext 2 1 font=small color=#7dd3fc "BACKUP"\ntext 2 10 font=small color=#6ee7b7 "{bkup.status|upper}"\ntext 2 18 font=small color=#ffffff "{bkup.age}"\nbar 2 26 48 3 value=bkup.repo_gb max=400 fill=#7dd3fc bg=#1e293b\ntext 2 30 font=tiny color=#94a3b8 "{bkup.repo_gb}GB {bkup.snapshots}SNP"',
    'PXS1\nname Backup\nbg #0b1220\ntext 2 1 font=small color=#7dd3fc "BACKUP"\ntext 2 10 font=small color=#6ee7b7 spacing=-1 w=48 overflow=shrink "{bkup.status|upper}"\ntext 2 18 font=small color=#ffffff w=50 overflow=shrink "{bkup.age}"\nbar 2 25 48 2 value=bkup.repo_gb max=400 fill=#7dd3fc bg=#1e293b\ntext 2 27 font=tiny color=#94a3b8 "{bkup.repo_gb}GB {bkup.snapshots}SNP"',
  ],
  Devdash: [
    'PXS1\nname Devdash\nbg #0b1220\ntext 2 1 font=small color=#7dd3fc "DEVDASH"\ntext 2 10 font=big color=#ffffff "{dd.running}"\ntext 16 14 font=small color=#94a3b8 "RUNNING"\nbar 2 26 48 3 value=dd.vm_pct max=100 fill=#6ee7b7 bg=#1e293b\ntext 2 30 font=tiny color=#94a3b8 "{dd.containers}CTN {dd.vm_pct}%RAM"',
    // The bottom line repeated the container count that RUNNING already shows.
    'PXS1\nname Devdash\nbg #0b1220\ntext 2 1 font=small color=#7dd3fc "DEVDASH"\ntext 2 10 font=big color=#ffffff "{dd.running}"\ntext 16 14 font=small color=#94a3b8 spacing=-1 w=36 overflow=shrink "RUNNING"\nbar 2 24 48 3 value=dd.vm_pct max=100 fill=#6ee7b7 bg=#1e293b\ntext 2 27 font=tiny color=#94a3b8 "{dd.containers}CTN {dd.vm_pct}%RAM"',
  ],
  GitHub: [
    'PXS1\nname GitHub\nbg #0b1220\ntext 2 1 font=small color=#7dd3fc "GITHUB 7D"\ntext 2 9 font=big color=#ffffff w=48 overflow=shrink "{gh.net|thousands}"\ntext 2 24 font=tiny color=#6ee7b7 "+{gh.added|thousands}"\ntext 30 24 font=tiny color=#fca5a5 "-{gh.deleted|thousands}"\nspark 2 29 48 3 series=gh.series color=#7dd3fc',
  ],
  // The CI Agents header read "CI" before it was renamed to "BK" (Buildkite).
  "CI Agents": [
    [
      "PXS1",
      "name CI Agents",
      "bg #0b1220",
      'text 1 1 font=tiny color=#7dd3fc "CI"',
      'text 18 1 font=tiny color=#94a3b8 w=33 align=right overflow=shrink "{bk.agents} AGENTS"',
      'text 2 9 font=big color=#6ee7b7 w=15 overflow=shrink "{bk.idle}"',
      'text 19 9 font=big color=#7dd3fc w=15 overflow=shrink "{bk.running}"',
      'text 36 9 font=big color="bk.waiting>0:#fbbf24;#6ee7b7" w=15 overflow=shrink "{bk.waiting}"',
      'text 2 25 font=tiny color=#6ee7b7 "IDLE"',
      'text 19 25 font=tiny color=#7dd3fc "RUN"',
      'text 36 25 font=tiny color=#fbbf24 "WAIT"',
    ].join("\n"),
  ],
  // The Hostpulse layout before the NAS joined: four rows at the wider pitch.
  Hostpulse: [hostpulseScr(HOSTPULSE_ROWS.slice(0, 4), [3, 10, 17, 24])],
  Traffic: [
    'PXS1\nname Traffic\nbg #0b1220\ntext 2 1 font=small color=#7dd3fc "TRAFFIC"\ntext 2 10 font=big color=#ffffff "{tc.day_count}"\ntext 28 14 font=small color=#94a3b8 "/{tc.target_days}D"\nbar 2 25 48 3 value=tc.percent max=100 fill=#7dd3fc bg=#1e293b\ntext 2 29 font=tiny color=#94a3b8 "{tc.percent}% {tc.segments}SEG"',
    'PXS1\nname Traffic\nbg #0b1220\ntext 2 1 font=small color=#7dd3fc "TRAFFIC"\ntext 2 10 font=big color=#ffffff "{tc.day_count}"\ntext 28 14 font=small color=#94a3b8 spacing=-1 w=24 overflow=shrink "/{tc.target_days}D"\nbar 2 23 48 3 value=tc.percent max=100 fill=#7dd3fc bg=#1e293b\ntext 2 27 font=tiny color=#94a3b8 spacing=-1 w=50 overflow=shrink "{tc.percent}% {tc.segments}SEG"',
  ],
};

// Screens that did not exist when earlier versions seeded the database;
// migrate inserts them when no screen of that name is present. Add a name here
// when a screen is added to SEED_SCREENS, so deployed databases pick it up.
const NEW_SCREEN_NAMES = ["Hostpulse", "CI Agents"];
const NEW_SCREENS = SEED_SCREENS.filter((s) =>
  NEW_SCREEN_NAMES.includes(s.name),
);

/**
 * In-place migrations for databases created by earlier versions.
 * - The Lighthouse clock scene moved from `animation` (plain animation, no
 *   clock overlay) to `clock` (pixeld clock mode with clock_style=Lighthouse).
 * - Built-in seed screens that drew text past the panel edge get their fixed
 *   layouts (only if the stored scr is still the old untouched seed value).
 * @param {DatabaseSync} db
 */
export function migrate(db) {
  db.prepare(
    `UPDATE screens SET kind = 'clock'
     WHERE name = 'Lighthouse' AND kind = 'animation' AND animation = 'Lighthouse'`,
  ).run();
  const updateLegacy = db.prepare(
    `UPDATE screens SET scr = ?, updated_at = ? WHERE name = ? AND scr = ?`,
  );
  const now = new Date().toISOString();
  for (const s of SEED_SCREENS) {
    const legacy = LEGACY_SEED_SCR[s.name];
    if (s.kind === "scr" && s.scr && legacy) {
      for (const old of legacy) updateLegacy.run(s.scr, now, s.name, old);
    }
  }
  // Screens added after a database was seeded need inserting: seedIfEmpty only
  // runs on an empty table. Placed last so existing sort_order values stand.
  for (const s of NEW_SCREENS) {
    const found = db
      .prepare(`SELECT COUNT(*) AS n FROM screens WHERE name = ?`)
      .get(s.name);
    if (found && Number(found.n) > 0) continue;
    const next = db
      .prepare(`SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM screens`)
      .get();
    db.prepare(
      `INSERT INTO screens (name, title, kind, scr, animation, dwell_seconds, sort_order, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(
      s.name,
      s.title,
      s.kind,
      s.scr,
      s.animation,
      s.dwell_seconds,
      Number(next?.n ?? 0),
      now,
      now,
    );
  }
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

const BRIGHTNESS_KEYS = {
  autoDim: "brightness_auto_dim",
  dayBrightness: "brightness_day",
  nightBrightness: "brightness_night",
  dayStart: "brightness_day_start",
  nightStart: "brightness_night_start",
  brightness: "brightness",
  overrideUntil: "brightness_override_until",
};

/**
 * Read the persisted brightness state: auto-dim schedule config, the last
 * applied brightness (null on a fresh database so the first tick applies the
 * schedule), and any active manual override expiry.
 * @param {DatabaseSync} db
 */
export function getBrightnessSettings(db) {
  const autoRaw = getSetting(db, BRIGHTNESS_KEYS.autoDim);
  const autoDim =
    autoRaw === null
      ? DEFAULT_BRIGHTNESS_CONFIG.autoDim
      : autoRaw !== "0" && autoRaw !== "false";
  /** @param {string} key @param {number} fallback */
  const intOr = (key, fallback) => {
    const raw = getSetting(db, key);
    if (raw === null) return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(100, Math.max(0, Math.round(n)));
  };
  /** @param {string} key @param {string} fallback */
  const timeOr = (key, fallback) => {
    const raw = getSetting(db, key);
    if (raw === null) return fallback;
    try {
      return normalizeTime(raw);
    } catch {
      return fallback;
    }
  };
  const brightnessRaw = getSetting(db, BRIGHTNESS_KEYS.brightness);
  const brightnessNum = Number(brightnessRaw);
  const brightness =
    brightnessRaw === null || !Number.isFinite(brightnessNum)
      ? null
      : Math.min(100, Math.max(0, Math.round(brightnessNum)));
  const overrideRaw = getSetting(db, BRIGHTNESS_KEYS.overrideUntil);
  const overrideUntil =
    overrideRaw && !Number.isNaN(Date.parse(overrideRaw)) ? overrideRaw : null;
  return {
    autoDim,
    dayBrightness: intOr(
      BRIGHTNESS_KEYS.dayBrightness,
      DEFAULT_BRIGHTNESS_CONFIG.dayBrightness,
    ),
    nightBrightness: intOr(
      BRIGHTNESS_KEYS.nightBrightness,
      DEFAULT_BRIGHTNESS_CONFIG.nightBrightness,
    ),
    dayStart: timeOr(
      BRIGHTNESS_KEYS.dayStart,
      DEFAULT_BRIGHTNESS_CONFIG.dayStart,
    ),
    nightStart: timeOr(
      BRIGHTNESS_KEYS.nightStart,
      DEFAULT_BRIGHTNESS_CONFIG.nightStart,
    ),
    brightness,
    overrideUntil,
  };
}

/**
 * Patch the auto-dim schedule config. Only the provided fields change; each is
 * validated and throws on an invalid value.
 * @param {DatabaseSync} db
 * @param {{ autoDim?: boolean, dayBrightness?: number, nightBrightness?: number, dayStart?: string, nightStart?: string }} patch
 */
export function updateBrightnessSettings(db, patch) {
  if (patch.autoDim !== undefined) {
    setSetting(db, BRIGHTNESS_KEYS.autoDim, patch.autoDim ? "1" : "0");
  }
  if (patch.dayBrightness !== undefined) {
    setSetting(
      db,
      BRIGHTNESS_KEYS.dayBrightness,
      String(validateBrightness(patch.dayBrightness)),
    );
  }
  if (patch.nightBrightness !== undefined) {
    setSetting(
      db,
      BRIGHTNESS_KEYS.nightBrightness,
      String(validateBrightness(patch.nightBrightness)),
    );
  }
  if (patch.dayStart !== undefined) {
    setSetting(db, BRIGHTNESS_KEYS.dayStart, normalizeTime(patch.dayStart));
  }
  if (patch.nightStart !== undefined) {
    setSetting(db, BRIGHTNESS_KEYS.nightStart, normalizeTime(patch.nightStart));
  }
  return getBrightnessSettings(db);
}

/**
 * Persist the brightness currently applied to the panel.
 * @param {DatabaseSync} db
 * @param {number} value
 * @returns {number}
 */
export function setStoredBrightness(db, value) {
  const n = validateBrightness(value);
  setSetting(db, BRIGHTNESS_KEYS.brightness, String(n));
  return n;
}

/**
 * Persist or clear the manual-override expiry (ISO timestamp).
 * @param {DatabaseSync} db
 * @param {string | null} iso
 */
export function setBrightnessOverrideUntil(db, iso) {
  setSetting(db, BRIGHTNESS_KEYS.overrideUntil, iso ? String(iso) : "");
}

export const DEFAULT_MANUAL_PAUSE_SECONDS = 30;
export const MANUAL_PAUSE_SECONDS_MIN = 1;
export const MANUAL_PAUSE_SECONDS_MAX = 3600;

/**
 * Seconds a manual step (pedal/UI/MCP) pauses auto-rotation. Stored in the
 * settings table; falls back to the default when unset or invalid.
 * @param {DatabaseSync} db
 * @returns {number}
 */
export function getManualPauseSeconds(db) {
  const raw = getSetting(db, "manual_pause_seconds");
  const n = Number(raw);
  if (raw === null || !Number.isFinite(n)) return DEFAULT_MANUAL_PAUSE_SECONDS;
  return Math.min(
    MANUAL_PAUSE_SECONDS_MAX,
    Math.max(MANUAL_PAUSE_SECONDS_MIN, Math.round(n)),
  );
}

/**
 * Persist the manual-step pause duration. Throws on an out-of-range value.
 * @param {DatabaseSync} db
 * @param {number} seconds
 * @returns {number}
 */
export function setManualPauseSeconds(db, seconds) {
  const n = Math.round(Number(seconds));
  if (
    !Number.isFinite(n) ||
    n < MANUAL_PAUSE_SECONDS_MIN ||
    n > MANUAL_PAUSE_SECONDS_MAX
  ) {
    throw new Error(
      `manual pause must be ${MANUAL_PAUSE_SECONDS_MIN}-${MANUAL_PAUSE_SECONDS_MAX} seconds`,
    );
  }
  setSetting(db, "manual_pause_seconds", String(n));
  return n;
}
