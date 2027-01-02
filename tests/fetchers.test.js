// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  parseDeepSeek,
  parseBuildkite,
  parseTraffic,
  parseBackupStatus,
  parseBackupHtml,
  parseDevdash,
  parseGithub,
  parseHostpulse,
  SourceManager,
} from "../src/lib/server/sources.js";
import { openDb, saveSnapshot } from "../src/lib/server/db.js";

describe("fetcher parsers", () => {
  it("parses deepseek widget", () => {
    const v = parseDeepSeek({
      today: {
        spent_today: 0.45,
        spent_yesterday: 0.19,
        normal_spend: 0.9,
        projected_spend: 0.75,
        current_balance: 7.71,
        prev_balance: 8.16,
      },
      currency: "USD",
      pacing: { label: "on track" },
    }).values;
    expect(v["ds.spent"]).toBeCloseTo(0.45);
    expect(v["ds.balance"]).toBeCloseTo(7.71);
    expect(v["ds.pct"]).toBe(50);
    expect(v["ds.pacing"]).toBe("on track");
    // No tone in this payload; the label "on track" counts as around normal.
    expect(v["ds.pace"]).toBe("around");
  });
  it("normalises the deepseek pacing tone for screen colours", () => {
    const vals = (pacing) =>
      parseDeepSeek({ today: { spent_today: 1 }, pacing }).values;
    expect(vals({ label: "above normal", tone: "warn" })["ds.pace"]).toBe(
      "above",
    );
    expect(vals({ label: "around normal", tone: "info" })["ds.pace"]).toBe(
      "around",
    );
    expect(vals({ label: "below normal", tone: "ok" })["ds.pace"]).toBe(
      "below",
    );
    // The widget's real pacing labels, including the ok-toned "on track":
    // around normal is blue, so the label wins over the tone there.
    expect(vals({ label: "above normal", tone: "warn" })["ds.pace"]).toBe(
      "above",
    );
    expect(vals({ label: "on track", tone: "ok" })["ds.pace"]).toBe("around");
    expect(vals({ label: "below avg", tone: "ok" })["ds.pace"]).toBe("below");
    expect(vals({ label: "no baseline", tone: "neutral" })["ds.pace"]).toBe("");
    // Tone alone is enough, and an unknown/absent pace colours as around.
    expect(vals({ tone: "warn" })["ds.pace"]).toBe("above");
    expect(vals({ tone: "ok" })["ds.pace"]).toBe("below");
    expect(vals({ tone: "neutral", label: "" })["ds.pace"]).toBe("");
    expect(vals(undefined)["ds.pace"]).toBe("");
  });
  it("parses buildkite summary", () => {
    const v = parseBuildkite({
      pipelines: 44,
      passed: 42,
      failed: 2,
      other: 0,
      failed_projects: ["a", "b"],
    }).values;
    expect(v).toMatchObject({
      "bk.passed": 42,
      "bk.failed": 2,
      "bk.pipelines": 44,
      "bk.failed_list": "a,b",
    });
  });
  it("parses the linux-ci queue counts buildkite-status folds into the summary", () => {
    const v = parseBuildkite({
      agents: 4,
      idle: 3,
      running: 1,
      waiting: 0,
    }).values;
    expect(v).toMatchObject({
      "bk.agents": 4,
      "bk.idle": 3,
      "bk.running": 1,
      "bk.waiting": 0,
    });
    // A summary from a buildkite-status that predates the counts reads 0, not
    // undefined, so the screen has a number to draw either way.
    expect(parseBuildkite({ passed: 1 }).values["bk.agents"]).toBe(0);
  });
  it("parses traffic retention", () => {
    const v = parseTraffic({
      days: "14 / 90",
      day_count: 14,
      target_days: 90,
      percent: 15.6,
      segments: 1971,
      dataset_bytes: 1073741824,
      oldest_day: "2026-12-19",
      target_reached: false,
    }).values;
    expect(v["tc.day_count"]).toBe(14);
    expect(v["tc.percent"]).toBe(15.6);
    expect(v["tc.dataset_gb"]).toBe(1);
    expect(v["tc.target_reached"]).toBe(false);
  });
  it("parses hostpulse hosts into per-host CPU values", () => {
    const v = parseHostpulse({
      generated_at: "2027-01-01T17:20:00Z",
      hosts: [
        { name: "ryzen", cpu_pct: 33.6, up: true },
        { name: "Mac-Studio", cpu_pct: 12, up: true },
        { name: "hub", cpu_pct: 140, up: true },
        { name: "tiny", cpu_pct: 96, up: false },
        { name: "", cpu_pct: 5 },
      ],
    }).values;
    expect(v).toEqual({
      "hp.hosts": 5,
      "hp.ryzen": 34,
      "hp.mac-studio": 12,
      "hp.hub": 100,
      "hp.tiny": 0,
    });
    expect(parseHostpulse(null).values).toEqual({ "hp.hosts": 0 });
  });
  it("parses backup status JSON", () => {
    const v = parseBackupStatus({
      verdict: "ok",
      age: "1h 35m",
      age_seconds: 5700,
      next_run: { display: "Jan 2, 3:30 AM" },
      state: {
        ok: true,
        last_success: "x",
        repo_bytes: 301248035422,
        snapshots: 18,
        containers: 107,
        snapshot_retention_days: 56,
      },
    }).values;
    expect(v["bkup.status"]).toBe("Backed up");
    expect(v["bkup.age"]).toBe("1h 35m");
    expect(v["bkup.snapshots"]).toBe(18);
    expect(v["bkup.repo_gb"]).toBe(281);
    expect(v["bkup.next_run"]).toBe("Jan 2, 3:30 AM");
  });
  it("parses backup tile HTML fallback", () => {
    const html = `<div class="tile" data-verdict="ok"><!--x--><div class="line"><strong><span class="dot ok"></span>Backed up</strong> <span class="at">Jan 1, 07:43</span></div> <div class="meta"><span>last 1h 35m ago</span> <span class="sep">·</span> <span>281 GB in repo</span> <span class="sep">·</span> <span>recover to Oct 22, 2026 (70d)</span></div></div>`;
    const v = parseBackupHtml(html).values;
    expect(v["bkup.status"]).toBe("Backed up");
    expect(v["bkup.verdict"]).toBe("ok");
    expect(v["bkup.age"]).toBe("1h 35m");
    expect(v["bkup.repo_gb"]).toBe(281);
    expect(v["bkup.retention_days"]).toBe(70);
  });
  it("parses devdash status", () => {
    const v = parseDevdash({
      vm_mem_total: 1073741824 * 10,
      vm_mem_used: 1073741824 * 2,
      container_count: 12,
      running_count: 6,
      devcontainer_footprint: 1073741824,
    }).values;
    expect(v["dd.running"]).toBe(6);
    expect(v["dd.containers"]).toBe(12);
    expect(v["dd.vm_pct"]).toBe(20);
    expect(v["dd.footprint_gb"]).toBe(1);
  });
  it("parses github weekly + daily", () => {
    const v = parseGithub(
      {
        generated_at: "x",
        a: { added: 10, deleted: 2, net: 8 },
        b: { added: 5, deleted: 1, net: 4 },
      },
      {
        days: [
          { repos: { a: { net: 3 } } },
          { repos: { a: { net: 5 }, b: { net: 4 } } },
        ],
      },
    ).values;
    expect(v["gh.net"]).toBe(12);
    expect(v["gh.added"]).toBe(15);
    expect(v["gh.repos"]).toBe(2);
    expect(v["gh.series"]).toEqual([3, 9]);
    expect(v["gh.daily_avg"]).toBe(6);
  });
});

describe("SourceManager caching", () => {
  it("serves last-known values when a source fails", async () => {
    const db = openDb(":memory:");
    saveSnapshot(
      db,
      "deepseek",
      { today: { spent_today: 1.23, normal_spend: 1 } },
      new Date().toISOString(),
    );
    const fetchImpl = async () => {
      throw new Error("offline");
    };
    const sm = new SourceManager({ db, env: {}, fetchImpl });
    expect(sm.getValues()["ds.spent"]).toBeCloseTo(1.23);
    const ok = await sm.refreshSource("deepseek");
    expect(ok).toBe(false);
    expect(sm.getValues()["ds.spent"]).toBeCloseTo(1.23);
    const status = sm.getStatus().find((s) => s.key === "deepseek");
    expect(status.ok).toBe(false);
    expect(status.lastError).toContain("offline");
  });
  it("updates values and snapshot on success", async () => {
    const db = openDb(":memory:");
    const fetchImpl = async () => ({
      ok: true,
      text: async () =>
        JSON.stringify({
          today: { spent_today: 2, normal_spend: 4, current_balance: 5 },
          pacing: { label: "ok" },
        }),
    });
    const sm = new SourceManager({ db, env: {}, fetchImpl });
    expect(await sm.refreshSource("deepseek")).toBe(true);
    expect(sm.getValues()["ds.spent"]).toBe(2);
    expect(sm.getStatus().find((s) => s.key === "deepseek").ok).toBe(true);
  });
});
