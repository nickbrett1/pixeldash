// Brightness schedule logic for the pixel panel. Pure functions only (no DB or
// MQTT), so the day/night and manual-override behaviour is unit-testable.
//
// Semantics:
// - The schedule has a day level (default 100%) from `dayStart` (default
//   07:00) and a night level (default 30%) from `nightStart` (default 20:00),
//   in the server's local time.
// - A manual brightness change is an override that holds until the NEXT
//   schedule boundary (the next occurrence of dayStart or nightStart). At that
//   boundary auto-dim resumes and applies the scheduled level.
// - With auto-dim disabled the schedule never runs and a manual value simply
//   persists.

export const DEFAULT_BRIGHTNESS_CONFIG = Object.freeze({
  autoDim: true,
  dayBrightness: 100,
  nightBrightness: 30,
  dayStart: "07:00",
  nightStart: "20:00",
});

/**
 * Parse a 24h "HH:MM" (also accepts "H:MM") into minutes since midnight.
 * @param {string} value
 * @returns {number} minutes 0..1439
 */
export function parseTime(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? "").trim());
  if (!m) throw new Error(`time must be HH:MM, got '${value}'`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) {
    throw new Error(`time must be HH:MM, got '${value}'`);
  }
  return h * 60 + min;
}

/**
 * Normalise a time to zero-padded "HH:MM". Throws when invalid.
 * @param {string} value
 * @returns {string}
 */
export function normalizeTime(value) {
  const total = parseTime(value);
  const h = Math.floor(total / 60);
  const min = total % 60;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/**
 * Round and range-check a brightness percentage (0..100). Throws when invalid.
 * @param {unknown} value
 * @returns {number}
 */
export function validateBrightness(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error("brightness must be 0-100");
  const rounded = Math.round(n);
  if (rounded < 0 || rounded > 100) {
    throw new Error("brightness must be 0-100");
  }
  return rounded;
}

/**
 * True when `date` falls in the night window.
 * @param {{ dayStart: string, nightStart: string }} config
 * @param {Date} date
 */
export function isNightAt(config, date) {
  const night = parseTime(config.nightStart);
  const day = parseTime(config.dayStart);
  if (night === day) return false;
  const now = date.getHours() * 60 + date.getMinutes();
  if (night > day) {
    // e.g. night 20:00, day 07:00 — night wraps past midnight.
    return now >= night || now < day;
  }
  // e.g. night 02:00, day 10:00 — night is a pre-dawn window.
  return now >= night && now < day;
}

/**
 * Local-time boundary date for one time of day, on `dayOffset` days from the
 * date's calendar day.
 * @param {Date} date
 * @param {number} minutes
 * @param {number} dayOffset
 */
function boundaryDate(date, minutes, dayOffset) {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + dayOffset,
    Math.floor(minutes / 60),
    minutes % 60,
    0,
    0,
  );
}

/**
 * Next schedule boundary strictly after `date` (the next dayStart or
 * nightStart), as a local-time Date.
 * @param {{ dayStart: string, nightStart: string }} config
 * @param {Date} date
 * @returns {Date}
 */
export function nextBoundary(config, date) {
  const times = [parseTime(config.dayStart), parseTime(config.nightStart)];
  let best = null;
  for (let dayOffset = 0; dayOffset <= 1; dayOffset++) {
    for (const minutes of times) {
      const candidate = boundaryDate(date, minutes, dayOffset);
      if (candidate.getTime() > date.getTime()) {
        if (!best || candidate.getTime() < best.getTime()) best = candidate;
      }
    }
  }
  // Two distinct times always yield a boundary within two days; guard anyway.
  if (!best) return boundaryDate(date, times[0], 1);
  return best;
}

/**
 * What the schedule wants right now.
 * @param {{ dayBrightness: number, nightBrightness: number, dayStart: string, nightStart: string }} config
 * @param {Date} date
 * @returns {{ period: 'day' | 'night', target: number, nextBoundary: Date }}
 */
export function resolveSchedule(config, date) {
  const night = isNightAt(config, date);
  return {
    period: night ? "night" : "day",
    target: night ? config.nightBrightness : config.dayBrightness,
    nextBoundary: nextBoundary(config, date),
  };
}

/**
 * Decide what the scheduler tick should do for the current settings and time.
 * @param {{
 *   autoDim: boolean,
 *   dayBrightness: number,
 *   nightBrightness: number,
 *   dayStart: string,
 *   nightStart: string,
 *   overrideUntil?: string | null
 * }} settings
 * @param {number} now epoch ms
 * @returns {{
 *   apply: boolean,
 *   target?: number,
 *   period?: 'day' | 'night',
 *   nextBoundary?: string,
 *   clearOverride: boolean,
 *   overrideActive: boolean
 * }}
 */
export function brightnessDecision(settings, now) {
  if (!settings.autoDim) {
    return { apply: false, clearOverride: false, overrideActive: false };
  }
  const untilMs =
    settings.overrideUntil && !Number.isNaN(Date.parse(settings.overrideUntil))
      ? Date.parse(settings.overrideUntil)
      : 0;
  if (untilMs && now < untilMs) {
    return { apply: false, clearOverride: false, overrideActive: true };
  }
  const sched = resolveSchedule(settings, new Date(now));
  return {
    apply: true,
    target: sched.target,
    period: sched.period,
    nextBoundary: sched.nextBoundary.toISOString(),
    clearOverride: Boolean(untilMs && now >= untilMs),
    overrideActive: false,
  };
}
