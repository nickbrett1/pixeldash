// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  openDb,
  migrate,
  getScreenByName,
  updateScreen,
} from "../src/lib/server/db.js";
import { SEED_SCREENS } from "../src/lib/server/seed.js";

const buildkite = SEED_SCREENS.find((s) => s.name === "Buildkite");
const devdash = SEED_SCREENS.find((s) => s.name === "Devdash");

const LEGACY_BUILDKITE =
  'PXS1\nname Buildkite\nbg #0b1220\ntext 2 1 font=small color=#7dd3fc "BUILDKITE"\n' +
  'text 2 10 font=big color=#6ee7b7 w=26 overflow=shrink "{bk.passed}"\n' +
  'text 27 10 font=big color=#fca5a5 w=23 overflow=shrink "{bk.failed}"\n' +
  'text 2 25 font=small color=#6ee7b7 "PASS"\n' +
  'text 27 25 font=small color=#fca5a5 "FAIL"';

describe("screen layout migration", () => {
  it("upgrades untouched legacy seed scr and keeps customised screens", () => {
    const db = openDb(":memory:");
    updateScreen(db, getScreenByName(db, "Buildkite").id, {
      scr: LEGACY_BUILDKITE,
    });
    updateScreen(db, getScreenByName(db, "Devdash").id, { scr: "custom" });

    migrate(db);

    expect(getScreenByName(db, "Buildkite").scr).toBe(buildkite.scr);
    expect(getScreenByName(db, "Devdash").scr).toBe("custom");
    expect(devdash.kind).toBe("scr");
  });
});
