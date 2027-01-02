// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  DEFAULT_BRIGHTNESS_CONFIG,
  parseTime,
  normalizeTime,
  validateBrightness,
  isNightAt,
  nextBoundary,
  resolveSchedule,
  brightnessDecision,
} from "../src/lib/server/brightness.js";
import {
  openDb,
  getBrightnessSettings,
  updateBrightnessSettings,
  setStoredBrightness,
  setBrightnessOverrideUntil,
} from "../src/lib/server/db.js";
import { pixelTopics } from "../src/lib/server/pixel.js";

const at = (hour, minute) => new Date(2027, 0, 1, hour, minute, 0, 0);

describe("brightness schedule logic", () => {
  it("parses and normalises times", () => {
    expect(parseTime("07:00")).toBe(420);
    expect(parseTime("7:05")).toBe(425);
    expect(normalizeTime("7:05")).toBe("07:05");
    expect(() => parseTime("24:00")).toThrow();
    expect(() => parseTime("noon")).toThrow();
  });

  it("validates brightness percentages", () => {
    expect(validateBrightness(0)).toBe(0);
    expect(validateBrightness("30")).toBe(30);
    expect(validateBrightness(100)).toBe(100);
    expect(() => validateBrightness(-1)).toThrow();
    expect(() => validateBrightness(101)).toThrow();
    expect(() => validateBrightness("x")).toThrow();
  });

  it("identifies day and night windows", () => {
    const cfg = DEFAULT_BRIGHTNESS_CONFIG;
    expect(isNightAt(cfg, at(6, 59))).toBe(true);
    expect(isNightAt(cfg, at(7, 0))).toBe(false);
    expect(isNightAt(cfg, at(19, 59))).toBe(false);
    expect(isNightAt(cfg, at(20, 0))).toBe(true);
    expect(isNightAt(cfg, at(23, 59))).toBe(true);
    expect(isNightAt(cfg, at(0, 30))).toBe(true);
  });

  it("supports a pre-dawn night window (nightStart before dayStart)", () => {
    const cfg = { dayStart: "10:00", nightStart: "02:00" };
    expect(isNightAt(cfg, at(1, 0))).toBe(false);
    expect(isNightAt(cfg, at(2, 0))).toBe(true);
    expect(isNightAt(cfg, at(9, 59))).toBe(true);
    expect(isNightAt(cfg, at(10, 0))).toBe(false);
  });

  it("resolves the schedule target and next boundary", () => {
    const cfg = { ...DEFAULT_BRIGHTNESS_CONFIG };
    const evening = resolveSchedule(cfg, at(20, 46));
    expect(evening.period).toBe("night");
    expect(evening.target).toBe(30);
    // Next boundary is 07:00 the following morning.
    expect(evening.nextBoundary.getTime()).toBe(at(7, 0).getTime() + 86400000);

    const lateAfternoon = resolveSchedule(cfg, at(19, 0));
    expect(lateAfternoon.period).toBe("day");
    expect(lateAfternoon.target).toBe(100);
    expect(lateAfternoon.nextBoundary.getTime()).toBe(at(20, 0).getTime());
  });

  it("finds the next boundary strictly after now", () => {
    const cfg = DEFAULT_BRIGHTNESS_CONFIG;
    expect(nextBoundary(cfg, at(7, 0)).getTime()).toBe(at(20, 0).getTime());
    expect(nextBoundary(cfg, at(20, 0)).getTime()).toBe(
      at(7, 0).getTime() + 86400000,
    );
  });

  it("manual override holds until the next schedule boundary", () => {
    const settings = {
      ...DEFAULT_BRIGHTNESS_CONFIG,
      overrideUntil: at(7, 0).toISOString(), // next boundary is 07:00 tomorrow type boundary
    };
    // Use a realistic boundary: tomorrow 07:00.
    const boundary = new Date(at(7, 0).getTime() + 86400000);
    const withOverride = { ...settings, overrideUntil: boundary.toISOString() };
    // 23:00 the same night: override still active, schedule does not apply.
    const held = brightnessDecision(withOverride, at(23, 0).getTime());
    expect(held.apply).toBe(false);
    expect(held.overrideActive).toBe(true);
    // After the boundary at 07:05: override clears and day target applies.
    const resumed = brightnessDecision(
      withOverride,
      new Date(at(7, 5).getTime() + 86400000).getTime(),
    );
    expect(resumed.apply).toBe(true);
    expect(resumed.clearOverride).toBe(true);
    expect(resumed.target).toBe(100);
  });

  it("does nothing while auto-dim is disabled", () => {
    const d = brightnessDecision(
      { ...DEFAULT_BRIGHTNESS_CONFIG, autoDim: false, overrideUntil: null },
      at(23, 0).getTime(),
    );
    expect(d.apply).toBe(false);
    expect(d.overrideActive).toBe(false);
  });

  it("publishes the brightness topic", () => {
    expect(pixelTopics("pixel2mqtt/pixel").brightness).toBe(
      "pixel2mqtt/pixel/brightness/set",
    );
  });
});

describe("brightness persistence", () => {
  it("defaults to 100/30 day 07:00 night 20:00 with auto-dim on", () => {
    const db = openDb(":memory:");
    const s = getBrightnessSettings(db);
    expect(s.autoDim).toBe(true);
    expect(s.dayBrightness).toBe(100);
    expect(s.nightBrightness).toBe(30);
    expect(s.dayStart).toBe("07:00");
    expect(s.nightStart).toBe("20:00");
    expect(s.brightness).toBeNull();
    expect(s.overrideUntil).toBeNull();
  });

  it("persists schedule updates and rejects invalid values", () => {
    const db = openDb(":memory:");
    const s = updateBrightnessSettings(db, {
      autoDim: false,
      dayBrightness: 80,
      nightBrightness: 15,
      dayStart: "6:30",
      nightStart: "21:45",
    });
    expect(s.autoDim).toBe(false);
    expect(s.dayBrightness).toBe(80);
    expect(s.nightBrightness).toBe(15);
    expect(s.dayStart).toBe("06:30");
    expect(s.nightStart).toBe("21:45");
    expect(() =>
      updateBrightnessSettings(db, { nightBrightness: 200 }),
    ).toThrow();
    expect(() => updateBrightnessSettings(db, { dayStart: "25:00" })).toThrow();
    // failed updates do not clobber stored values
    expect(getBrightnessSettings(db).nightBrightness).toBe(15);
  });

  it("stores applied brightness and override expiry", () => {
    const db = openDb(":memory:");
    expect(setStoredBrightness(db, 42)).toBe(42);
    expect(getBrightnessSettings(db).brightness).toBe(42);
    expect(() => setStoredBrightness(db, -5)).toThrow();
    const iso = at(7, 0).toISOString();
    setBrightnessOverrideUntil(db, iso);
    expect(getBrightnessSettings(db).overrideUntil).toBe(iso);
    setBrightnessOverrideUntil(db, null);
    expect(getBrightnessSettings(db).overrideUntil).toBeNull();
  });
});
