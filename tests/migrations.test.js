// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  openDb,
  migrate,
  getScreenByName,
  updateScreen,
} from "../src/lib/server/db.js";
import {
  HOSTPULSE_ROWS,
  SEED_SCREENS,
  hostpulseScr,
} from "../src/lib/server/seed.js";

const buildkite = SEED_SCREENS.find((s) => s.name === "Buildkite");
const devdash = SEED_SCREENS.find((s) => s.name === "Devdash");
const backup = SEED_SCREENS.find((s) => s.name === "Backup");
const traffic = SEED_SCREENS.find((s) => s.name === "Traffic");
const hostpulse = SEED_SCREENS.find((s) => s.name === "Hostpulse");
const ciAgents = SEED_SCREENS.find((s) => s.name === "CI Agents");
const deepseek = SEED_SCREENS.find((s) => s.name === "DeepSeek");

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

// The DeepSeek spend figure was white and the bar fixed blue before the
// pacing tone coloured them.
const LEGACY_DEEPSEEK =
  'PXS1\nname DeepSeek\nbg #0b1220\ntext 2 1 font=small color=#7dd3fc "DEEPSEEK"\n' +
  'text 2 10 font=big color=#ffffff w=48 overflow=shrink "{ds.spent|dec:2}"\n' +
  "bar 2 25 48 2 value=ds.pct max=100 fill=#7dd3fc bg=#1e293b\n" +
  'text 2 27 font=tiny color=#94a3b8 "BAL {ds.balance|dec:2}"';

// The Traffic layout shipped before the segment count was dropped from the
// tiny line.
const LEGACY_TRAFFIC =
  'PXS1\nname Traffic\nbg #0b1220\ntext 2 1 font=small color=#7dd3fc "TRAFFIC"\n' +
  'text 2 10 font=big color=#ffffff "{tc.day_count}"\n' +
  'text 28 14 font=small color=#94a3b8 spacing=-1 w=24 overflow=shrink "/{tc.target_days}D"\n' +
  "bar 2 23 48 3 value=tc.percent max=100 fill=#7dd3fc bg=#1e293b\n" +
  'text 2 27 font=tiny color=#94a3b8 spacing=-1 w=50 overflow=shrink "{tc.percent}% {tc.segments}SEG"';

// The CI Agents header read "CI" before it became "BK" (Buildkite).
const LEGACY_CI_AGENTS =
  'PXS1\nname CI Agents\nbg #0b1220\ntext 1 1 font=tiny color=#7dd3fc "CI"\n' +
  'text 18 1 font=tiny color=#94a3b8 w=33 align=right overflow=shrink "{bk.agents} AGENTS"\n' +
  'text 2 9 font=big color=#6ee7b7 w=15 overflow=shrink "{bk.idle}"\n' +
  'text 19 9 font=big color=#7dd3fc w=15 overflow=shrink "{bk.running}"\n' +
  'text 36 9 font=big color="bk.waiting>0:#fbbf24;#6ee7b7" w=15 overflow=shrink "{bk.waiting}"\n' +
  'text 2 25 font=tiny color=#6ee7b7 "IDLE"\n' +
  'text 19 25 font=tiny color=#7dd3fc "RUN"\n' +
  'text 36 25 font=tiny color=#fbbf24 "WAIT"';

// The Devdash bottom line repeated the container count RUNNING already shows.
const LEGACY_DEVDASH =
  'PXS1\nname Devdash\nbg #0b1220\ntext 2 1 font=small color=#7dd3fc "DEVDASH"\n' +
  'text 2 10 font=big color=#ffffff "{dd.running}"\n' +
  'text 16 14 font=small color=#94a3b8 spacing=-1 w=36 overflow=shrink "RUNNING"\n' +
  "bar 2 24 48 3 value=dd.vm_pct max=100 fill=#6ee7b7 bg=#1e293b\n" +
  'text 2 27 font=tiny color=#94a3b8 "{dd.containers}CTN {dd.vm_pct}%RAM"';

describe("screen layout migration", () => {
  it("upgrades untouched legacy seed scr and keeps customised screens", () => {
    const db = openDb(":memory:");
    updateScreen(db, getScreenByName(db, "Buildkite").id, {
      scr: LEGACY_BUILDKITE,
    });
    updateScreen(db, getScreenByName(db, "Backup").id, {
      scr: LEGACY_BACKUP,
    });
    updateScreen(db, getScreenByName(db, "Traffic").id, {
      scr: LEGACY_TRAFFIC,
    });
    updateScreen(db, getScreenByName(db, "Devdash").id, { scr: "custom" });

    migrate(db);

    expect(getScreenByName(db, "Buildkite").scr).toBe(buildkite.scr);
    expect(getScreenByName(db, "Backup").scr).toBe(backup.scr);
    expect(getScreenByName(db, "Backup").scr).not.toContain("SNP");
    expect(getScreenByName(db, "Traffic").scr).toBe(traffic.scr);
    expect(getScreenByName(db, "Traffic").scr).not.toContain("SEG");
    expect(getScreenByName(db, "Devdash").scr).toBe("custom");
    expect(devdash.kind).toBe("scr");
  });
  it("adds screens that did not exist when the database was seeded", () => {
    const db = openDb(":memory:");
    // A database from the version before Hostpulse: delete it, then migrate.
    db.prepare("DELETE FROM screens WHERE name = ?").run("Hostpulse");
    migrate(db);
    const added = getScreenByName(db, "Hostpulse");
    expect(added.scr).toBe(hostpulse.scr);
    expect(added.enabled).toBe(1);
    // Idempotent: a second run does not duplicate the screen.
    migrate(db);
    const rows = db
      .prepare("SELECT COUNT(*) AS n FROM screens WHERE name = ?")
      .get("Hostpulse");
    expect(Number(rows.n)).toBe(1);
  });
  it("upgrades an untouched four-row Hostpulse to the five-row layout with NAS", () => {
    const db = openDb(":memory:");
    const before = hostpulseScr(HOSTPULSE_ROWS.slice(0, 4), [3, 10, 17, 24]);
    db.prepare("UPDATE screens SET scr = ? WHERE name = ?").run(
      before,
      "Hostpulse",
    );
    migrate(db);
    const after = getScreenByName(db, "Hostpulse");
    expect(after.scr).toBe(hostpulse.scr);
    expect(after.scr).toContain("hp.nas");
    // An edited layout is the user's, not the seed's: leave it alone.
    db.prepare("UPDATE screens SET scr = ? WHERE name = ?").run(
      before + "\n",
      "Hostpulse",
    );
    migrate(db);
    expect(getScreenByName(db, "Hostpulse").scr).toBe(before + "\n");
  });
  it("drops the duplicate CTN count from the Devdash bottom line", () => {
    const db = openDb(":memory:");
    db.prepare("UPDATE screens SET scr = ? WHERE name = ?").run(
      LEGACY_DEVDASH,
      "Devdash",
    );
    migrate(db);
    const after = getScreenByName(db, "Devdash");
    expect(after.scr).toBe(devdash.scr);
    expect(after.scr).not.toContain("CTN");
    expect(after.scr).toContain("{dd.vm_pct}%RAM");
  });
  it("colours the DeepSeek spend figure by pacing tone", () => {
    const db = openDb(":memory:");
    db.prepare("UPDATE screens SET scr = ? WHERE name = ?").run(
      LEGACY_DEEPSEEK,
      "DeepSeek",
    );
    migrate(db);
    const after = getScreenByName(db, "DeepSeek");
    expect(after.scr).toBe(deepseek.scr);
    expect(after.scr).toContain("ds.pace==above:#fdba74");
    expect(after.scr).toContain("ds.pace==below:#6ee7b7");
    // An edited layout is left alone.
    db.prepare("UPDATE screens SET scr = ? WHERE name = ?").run(
      "PXS1\nname DeepSeek\nbg #0b1220",
      "DeepSeek",
    );
    migrate(db);
    expect(getScreenByName(db, "DeepSeek").scr).toBe(
      "PXS1\nname DeepSeek\nbg #0b1220",
    );
  });
  it("replaces the CI Agents CI header with BK", () => {
    const db = openDb(":memory:");
    db.prepare("UPDATE screens SET scr = ? WHERE name = ?").run(
      LEGACY_CI_AGENTS,
      "CI Agents",
    );
    migrate(db);
    const after = getScreenByName(db, "CI Agents");
    expect(after.scr).toBe(ciAgents.scr);
    expect(after.scr).not.toContain('"CI"');
    expect(after.scr).toContain('"BK"');
    // An edited layout is the user's: leave it alone.
    db.prepare("UPDATE screens SET scr = ? WHERE name = ?").run(
      LEGACY_CI_AGENTS + "\n",
      "CI Agents",
    );
    migrate(db);
    expect(getScreenByName(db, "CI Agents").scr).toBe(LEGACY_CI_AGENTS + "\n");
  });
  it("inserts every screen added after the seed, including CI Agents", () => {
    const db = openDb(":memory:");
    db.prepare("DELETE FROM screens WHERE name IN (?, ?)").run(
      "Hostpulse",
      "CI Agents",
    );
    migrate(db);
    expect(getScreenByName(db, "Hostpulse").scr).toBe(hostpulse.scr);
    expect(getScreenByName(db, "CI Agents").scr).toBe(ciAgents.scr);
    // Appended, not spliced in ahead of the screens that were already there.
    const order = db
      .prepare("SELECT name FROM screens ORDER BY sort_order")
      .all()
      .map((r) => r.name);
    expect(order.indexOf("CI Agents")).toBe(order.length - 1);
    expect(order.indexOf("Hostpulse")).toBe(order.length - 2);
  });
});
