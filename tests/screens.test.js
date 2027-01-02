// @vitest-environment node
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
  SEED_SCREENS,
  previewScr,
  animationPreviewScr,
} from "../src/lib/server/seed.js";

// screenrender.js is a browser/vendored UMD bundle with no ESM exports; load
// it into a sandboxed module object the same way the browser would.
const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(
  join(here, "../src/lib/render/screenrender.js"),
  "utf8",
);
const sandbox = {
  module: { exports: {} },
  exports: {},
  console,
  TextEncoder,
  TextDecoder,
  atob,
  btoa,
};
sandbox.globalThis = sandbox;
// eslint-disable-next-line sonarjs/code-eval -- path is a literal in this repo
vm.runInNewContext(src, sandbox);
const SR = sandbox.module.exports;

describe("seed screens", () => {
  it("seeds the required nine screens in order", () => {
    expect(SEED_SCREENS.map((s) => s.name)).toEqual([
      "Lighthouse",
      "DeepSeek",
      "Buildkite",
      "Backup",
      "Devdash",
      "GitHub",
      "Traffic",
      "Hostpulse",
      "CI Agents",
    ]);
    expect(SEED_SCREENS[0].kind).toBe("clock");
    expect(SEED_SCREENS[0].animation).toBe("Lighthouse");
  });
  it("every scr parses with no errors and renders 52x32 RGB", () => {
    for (const screen of SEED_SCREENS) {
      const scr = previewScr(screen);
      const parsed = SR.parse(scr, screen.name);
      expect(parsed.errors, screen.name).toEqual([]);
      const typed = {};
      SR.applyMessage(
        typed,
        {
          "ds.spent": 0.45,
          "ds.pct": 50,
          "ds.balance": 7.71,
          "bk.passed": 42,
          "bk.failed": 2,
          "bk.agents": 4,
          "bk.idle": 3,
          "bk.running": 1,
          "bk.waiting": 0,
          "bkup.status": "Backed up",
          "bkup.age": "1h 35m",
          "bkup.repo_gb": 281,
          "bkup.snapshots": 18,
          "dd.running": 6,
          "dd.containers": 12,
          "dd.vm_pct": 8,
          "gh.net": 1234,
          "gh.added": 2000,
          "gh.deleted": 766,
          "gh.series": [1, 4, 2, 8, 3, 6, 5],
          "tc.day_count": 14,
          "tc.target_days": 90,
          "tc.percent": 15.6,
          "tc.segments": 1971,
          "hp.ryzen": 34,
          "hp.mac-studio": 12,
          "hp.hub": 71,
          "hp.tiny": 96,
          "hp.nas": 12,
          "hp.hosts": 5,
        },
        1000,
      );
      const rgb = SR.render(parsed, { values: typed, now: 1000 });
      expect(rgb.length).toBe(52 * 32 * 3);
      expect(Array.from(rgb).some((v) => v !== 0)).toBe(true);
    }
  });
  it("every seed element stays inside the 52x32 panel", () => {
    const sample = {
      "ds.spent": 0.93,
      "ds.pct": 106.9,
      "ds.balance": 7.23,
      "bk.passed": 43,
      "bk.failed": 1,
      "bk.agents": 4,
      "bk.idle": 3,
      "bk.running": 1,
      "bk.waiting": 0,
      "bkup.status": "Backed up",
      "bkup.age": "2h 34m",
      "bkup.repo_gb": 281,
      "bkup.snapshots": 18,
      "dd.running": 7,
      "dd.containers": 7,
      "dd.vm_pct": 10,
      "gh.net": 16806,
      "gh.added": 26661,
      "gh.deleted": 9855,
      "gh.series": [11473, -1243, 3182, 1113, 1818, 337, 126],
      "tc.day_count": 14,
      "tc.target_days": 90,
      "tc.percent": 15.6,
      "tc.segments": 1977,
      "hp.ryzen": 100,
      "hp.mac-studio": 0,
      "hp.hub": 60,
      "hp.tiny": 61,
      "hp.nas": 7,
      "hp.hosts": 5,
    };
    for (const screen of SEED_SCREENS) {
      const parsed = SR.parse(previewScr(screen), screen.name);
      const typed = {};
      SR.applyMessage(typed, sample, 1000);
      const ctx = { values: typed, now: 1000 };
      for (const el of parsed.elements) {
        const box = SR.bounds(el, ctx);
        expect(
          box.x,
          `${screen.name} ${el.text || el.type} left`,
        ).toBeGreaterThanOrEqual(0);
        expect(
          box.y,
          `${screen.name} ${el.text || el.type} top`,
        ).toBeGreaterThanOrEqual(0);
        expect(
          box.x + box.w,
          `${screen.name} ${el.text || el.type} right`,
        ).toBeLessThanOrEqual(52);
        expect(
          box.y + box.h,
          `${screen.name} ${el.text || el.type} bottom`,
        ).toBeLessThanOrEqual(32);
      }
    }
  });
  it("animation preview scr is valid", () => {
    const parsed = SR.parse(
      animationPreviewScr({
        title: "Lighthouse clock",
        animation: "Lighthouse",
      }),
      "Lighthouse",
    );
    expect(parsed.errors).toEqual([]);
  });
  it("colours the DeepSeek spend by pacing tone", () => {
    const screen = SEED_SCREENS.find((s) => s.name === "DeepSeek");
    const parsed = SR.parse(previewScr(screen), screen.name);
    const hex = (h) => [
      parseInt(h.slice(1, 3), 16),
      parseInt(h.slice(3, 5), 16),
      parseInt(h.slice(5, 7), 16),
    ];
    /** @param {string} pace @param {string} colour */
    const has = (pace, colour) => {
      const typed = {};
      SR.applyMessage(
        typed,
        {
          "ds.spent": 1.97,
          "ds.pct": 120,
          "ds.balance": 5.89,
          "ds.pace": pace,
        },
        1000,
      );
      const rgb = SR.render(parsed, { values: typed, now: 1000 });
      const want = hex(colour);
      for (let i = 0; i < rgb.length; i += 3) {
        if (
          rgb[i] === want[0] &&
          rgb[i + 1] === want[1] &&
          rgb[i + 2] === want[2]
        ) {
          return true;
        }
      }
      return false;
    };
    expect(has("above", "#fdba74")).toBe(true); // orange
    expect(has("around", "#7dd3fc")).toBe(true); // blue
    expect(has("below", "#6ee7b7")).toBe(true); // green
    expect(has("", "#7dd3fc")).toBe(true); // unknown pace = blue
    expect(has("above", "#6ee7b7")).toBe(false);
  });
  it("formats values through templates", () => {
    const parsed = SR.parse(
      'PXS1\nname T\ntext 0 0 font=small "{ds.spent|dec:2}"',
      "T",
    );
    expect(
      SR.formatText("{ds.spent|dec:2}", {
        values: { "ds.spent": { type: "num", num: 0.45, upd: 0 } },
      }).text,
    ).toBe("0.45");
    expect(parsed.errors).toEqual([]);
  });
});
