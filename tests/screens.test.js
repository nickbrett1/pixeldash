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
  it("seeds the required seven screens in order", () => {
    expect(SEED_SCREENS.map((s) => s.name)).toEqual([
      "Lighthouse",
      "DeepSeek",
      "Buildkite",
      "Backup",
      "Devdash",
      "GitHub",
      "Traffic",
    ]);
    expect(SEED_SCREENS[0].kind).toBe("animation");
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
        },
        1000,
      );
      const rgb = SR.render(parsed, { values: typed, now: 1000 });
      expect(rgb.length).toBe(52 * 32 * 3);
      expect(Array.from(rgb).some((v) => v !== 0)).toBe(true);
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
