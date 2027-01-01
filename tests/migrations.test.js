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
const backup = SEED_SCREENS.find((s) => s.name === "Backup");

const LEGACY_BUILDKITE =
  'PXS1\nname Buildkite\nbg #0b1220\ntext 2 1 font=small color=#7dd3fc "BUILDKITE"\n' +
  'text 2 10 font=big color=#6ee7b7 w=26 overflow=shrink "{bk.passed}"\n' +
  'text 27 10 font=big color=#fca5a5 w=23 overflow=shrink "{bk.failed}"\n' +
  'text 2 25 font=small color=#6ee7b7 "PASS"\n' +
  'text 27 25 font=small color=#fca5a5 "FAIL"';

// The bounds-fixed Backup layout shipped before the cryptic "18SNP" suffix
// was dropped; it still had the snapshot count in the tiny line.
const LEGACY_BACKUP =
  'PXS1\nname Backup\nbg #0b1220\ntext 2 1 font=small color=#7dd3fc "BACKUP"\n' +
  'text 2 10 font=small color=#6ee7b7 spacing=-1 w=48 overflow=shrink "{bkup.status|upper}"\n' +
  'text 2 18 font=small color=#ffffff w=50 overflow=shrink "{bkup.age}"\n' +
  "bar 2 25 48 2 value=bkup.repo_gb max=400 fill=#7dd3fc bg=#1e293b\n" +
  'text 2 27 font=tiny color=#94a3b8 "{bkup.repo_gb}GB {bkup.snapshots}SNP"';

describe("screen layout migration", () => {
  it("upgrades untouched legacy seed scr and keeps customised screens", () => {
    const db = openDb(":memory:");
    updateScreen(db, getScreenByName(db, "Buildkite").id, {
      scr: LEGACY_BUILDKITE,
    });
    updateScreen(db, getScreenByName(db, "Backup").id, {
      scr: LEGACY_BACKUP,
    });
    updateScreen(db, getScreenByName(db, "Devdash").id, { scr: "custom" });

    migrate(db);

    expect(getScreenByName(db, "Buildkite").scr).toBe(buildkite.scr);
    expect(getScreenByName(db, "Backup").scr).toBe(backup.scr);
    expect(getScreenByName(db, "Backup").scr).not.toContain("SNP");
    expect(getScreenByName(db, "Devdash").scr).toBe("custom");
    expect(devdash.kind).toBe("scr");
  });
});
