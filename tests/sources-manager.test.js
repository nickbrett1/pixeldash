// @vitest-environment node
import { describe, it, expect } from "vitest";
import { SourceManager, buildSourceDefs } from "../src/lib/server/sources.js";
import { openDb, saveSnapshot } from "../src/lib/server/db.js";

const NOW = new Date().toISOString();

function jsonRes(obj) {
  return { ok: true, status: 200, text: async () => JSON.stringify(obj) };
}

function htmlRes(html) {
  return { ok: true, status: 200, text: async () => html };
}

const BACKUP_HTML =
  '<div class="tile" data-verdict="ok"><div class="line"><strong>Backed up</strong></div>' +
  '<div class="meta"><span>last 1h ago</span> <span>281 GB in repo</span></div></div>';

/** Route mock fetch by URL fragment; unrouted URLs reject like a dead host. */
function makeFetch(overrides = {}) {
  const calls = [];
  const impl = async (url) => {
    calls.push(String(url));
    for (const [frag, handler] of Object.entries(overrides)) {
      if (String(url).includes(frag)) {
        return typeof handler === "function" ? handler(url) : handler;
      }
    }
    throw new Error(`ECONNREFUSED ${url}`);
  };
  impl.calls = calls;
  return impl;
}

describe("SourceManager full refresh", () => {
  const env = {
    DEEPSEEK_URL: "http://deepseek.test/widget.json",
    TRAFFIC_URL: "http://traffic.test/retention.json",
    BACKUP_URL: "http://backup.test/",
    DEVDASH_URL: "http://devdash.test/",
    GITHUB_STATS_URL: "http://gh.test/stats/",
    HOSTPULSE_URL: "http://hostpulse.test/hosts.json",
  };

  it("fetches every source, falls back for backup HTML and an absent github daily", async () => {
    const db = openDb(":memory:");
    const fetchImpl = makeFetch({
      "deepseek.test": jsonRes({
        today: {
          spent_today: 1,
          normal_spend: 2,
          current_balance: 10,
          prev_balance: 11,
        },
        pacing: { label: "on track" },
      }),
      "127.0.0.1:8834": () => {
        throw new Error("connect ECONNREFUSED 127.0.0.1:8834");
      },
      "192.168.1.69:8834": jsonRes({
        pipelines: 10,
        passed: 9,
        failed: 1,
        other: 0,
        failed_projects: ["x"],
      }),
      "traffic.test": jsonRes({
        day_count: 3,
        target_days: 90,
        percent: 3.3,
        dataset_bytes: 1024 ** 3,
      }),
      "backup.test/api/status": {
        ok: false,
        status: 500,
        text: async () => "",
      },
      "backup.test/tile": htmlRes(BACKUP_HTML),
      "devdash.test": jsonRes({
        vm_mem_total: 1024 ** 3 * 10,
        vm_mem_used: 1024 ** 3 * 5,
        container_count: 4,
        running_count: 2,
      }),
      "gh.test/stats/weekly.json": jsonRes({
        a: { added: 4, deleted: 1, net: 3 },
      }),
      "gh.test/stats/daily.json": () => {
        throw new Error("daily missing");
      },
      "hostpulse.test": jsonRes({
        hosts: [
          { name: "ryzen", cpu_pct: 34.4, up: true },
          { name: "mac-studio", cpu_pct: 12, up: true },
          { name: "hub", cpu_pct: 71, up: true },
          { name: "tiny", cpu_pct: 96, up: false },
        ],
      }),
    });
    let published = null;
    const sm = new SourceManager({
      db,
      env,
      fetchImpl,
      intervalMs: 100000,
      onValues: (v) => {
        published = v;
      },
    });
    await sm.refreshAll();
    const v = sm.getValues();
    expect(v["ds.spent"]).toBe(1);
    expect(v["bk.passed"]).toBe(9);
    expect(v["tc.day_count"]).toBe(3);
    expect(v["bkup.status"]).toBe("Backed up");
    expect(v["dd.running"]).toBe(2);
    expect(v["gh.net"]).toBe(3);
    expect(v["hp.ryzen"]).toBe(34);
    expect(v["hp.mac-studio"]).toBe(12);
    expect(v["hp.tiny"]).toBe(0); // down reads empty, not the last value
    expect(published).toMatchObject({ "ds.spent": 1, "tc.day_count": 3 });
    // The failed loopback buildkite candidate was retried on the LAN address.
    expect(fetchImpl.calls.some((u) => u.includes("127.0.0.1:8834"))).toBe(
      true,
    );
    expect(fetchImpl.calls.some((u) => u.includes("192.168.1.69:8834"))).toBe(
      true,
    );
    for (const s of sm.getStatus()) {
      expect(s.ok).toBe(true);
      expect(s.lastError).toBeNull();
      expect(s.ageSeconds).toBeGreaterThanOrEqual(0);
    }
  });

  it("keeps going when post-processing fails and reports per-source errors", async () => {
    const db = openDb(":memory:");
    const fetchImpl = async () => ({
      ok: true,
      status: 200,
      text: async () => "not json at all",
    });
    const sm = new SourceManager({ db, env, fetchImpl });
    await sm.refreshAll();
    const status = Object.fromEntries(sm.getStatus().map((s) => [s.key, s]));
    for (const key of [
      "deepseek",
      "buildkite",
      "traffic",
      "devdash",
      "github",
    ]) {
      expect(status[key].ok).toBe(false);
      expect(status[key].lastError).toMatch(/invalid JSON/);
    }
    // backup falls back to scraping /tile, and "not json at all" has no fields
    expect(status.backup.ok).toBe(true);
    const values = sm.getValues();
    expect(Object.keys(values).filter((k) => !k.startsWith("bkup."))).toEqual(
      [],
    );
    expect(values["bkup.status"]).toBe("unknown");
    expect(await sm.refreshSource("does-not-exist")).toBe(false);
  });

  it("ignores a throwing onValues callback", async () => {
    const db = openDb(":memory:");
    const fetchImpl = makeFetch({
      "deepseek.test": jsonRes({ today: { spent_today: 1, normal_spend: 1 } }),
    });
    const sm = new SourceManager({
      db,
      env,
      fetchImpl,
      onValues: () => {
        throw new Error("mqtt offline");
      },
    });
    await expect(sm.refreshAll()).resolves.toBeUndefined();
    expect(sm.getValues()["ds.spent"]).toBe(1);
  });

  it("does not call onValues when nothing refreshed", async () => {
    const db = openDb(":memory:");
    let called = 0;
    const sm = new SourceManager({
      db,
      env,
      fetchImpl: async () => {
        throw new Error("offline");
      },
      onValues: () => {
        called += 1;
      },
    });
    await sm.refreshAll();
    expect(called).toBe(0);
  });

  it("start() refreshes once and stop() clears the timer", async () => {
    const db = openDb(":memory:");
    const sm = new SourceManager({
      db,
      env,
      fetchImpl: async () => {
        throw new Error("offline");
      },
      intervalMs: 50,
    });
    sm.start();
    expect(sm.timer).toBeTruthy();
    const firstTimer = sm.timer;
    sm.start(); // idempotent: existing timer kept
    expect(sm.timer).toBe(firstTimer);
    sm.stop();
    expect(sm.timer).toBeNull();
    sm.stop(); // no-op
  });
});

describe("SourceManager cached snapshots", () => {
  it("rehydrates values for every source key from stored snapshots", () => {
    const db = openDb(":memory:");
    saveSnapshot(
      db,
      "deepseek",
      { today: { spent_today: 0.5, normal_spend: 1 } },
      NOW,
    );
    saveSnapshot(db, "buildkite", { passed: 2, failed: 1, pipelines: 3 }, NOW);
    saveSnapshot(db, "traffic", { day_count: 5, target_days: 90 }, NOW);
    saveSnapshot(db, "backup", { html: BACKUP_HTML }, NOW);
    saveSnapshot(
      db,
      "devdash",
      { container_count: 2, running_count: 1, vm_mem_total: 100 },
      NOW,
    );
    saveSnapshot(
      db,
      "github",
      { weekly: { a: { added: 1, deleted: 0, net: 1 } }, daily: null },
      NOW,
    );
    saveSnapshot(
      db,
      "hostpulse",
      { hosts: [{ name: "hub", cpu_pct: 55, up: true }] },
      NOW,
    );
    saveSnapshot(db, "unknown-key", { a: 1 }, NOW);
    saveSnapshot(db, "traffic", { day_count: 5 }, "not-a-date");

    const sm = new SourceManager({
      db,
      env: {},
      fetchImpl: async () => {
        throw new Error("offline");
      },
    });
    const v = sm.getValues();
    expect(v["ds.spent"]).toBe(0.5);
    expect(v["bk.passed"]).toBe(2);
    expect(v["tc.day_count"]).toBe(5);
    expect(v["bkup.status"]).toBe("Backed up");
    expect(v["dd.running"]).toBe(1);
    expect(v["gh.net"]).toBe(1);
    expect(v["hp.hub"]).toBe(55);
    // valuesFromSnapshot default branch for an unknown key
    expect(sm.valuesFromSnapshot("unknown-key", { a: 1 })).toEqual({});
    // backup snapshot without html uses the JSON parser
    expect(
      sm.valuesFromSnapshot("backup", { verdict: "ok", age: "2h" })["bkup.age"],
    ).toBe("2h");
    const status = sm.getStatus(Date.now());
    expect(status.every((s) => s.fetchedAt !== null)).toBe(true);
    expect(status.find((s) => s.key === "deepseek").ageSeconds).not.toBeNull();
  });

  it("ignores a corrupt snapshot and reports null age when never fetched", () => {
    const db = openDb(":memory:");
    // saveSnapshot JSON-encodes; write a broken row directly to exercise the catch.
    db.prepare(
      "INSERT OR REPLACE INTO snapshots (source, json, fetched_at) VALUES (?, ?, ?)",
    ).run("deepseek", "{not json", NOW);
    const sm = new SourceManager({
      db,
      env: {},
      fetchImpl: async () => {
        throw new Error("offline");
      },
    });
    expect(sm.getValues()["ds.spent"]).toBeUndefined();
    const ds = sm.getStatus().find((s) => s.key === "deepseek");
    expect(ds.fetchedAt).toBeNull();
    expect(ds.ageSeconds).toBeNull();
    expect(ds.ok).toBe(true);
  });
});

describe("buildSourceDefs", () => {
  it("honours env overrides and trims trailing slashes", () => {
    const defs = buildSourceDefs(
      {
        DEEPSEEK_URL: " http://d.test/w ",
        BUILDKITE_URL: "http://bk.test/s",
        TRAFFIC_URL: "",
        BACKUP_URL: "http://b.test/",
        DEVDASH_URL: "http://dd.test/",
        GITHUB_STATS_URL: "http://gh.test/stats/",
      },
      async () => {
        throw new Error("unused");
      },
      1000,
    );
    const byKey = Object.fromEntries(defs.map((d) => [d.key, d]));
    expect(byKey.deepseek.url).toBe("http://d.test/w");
    expect(byKey.buildkite.url).toBe("http://bk.test/s");
    // empty string falls back to the default
    expect(byKey.traffic.url).toBe("http://192.168.1.69:8860/retention.json");
    expect(byKey.backup.url).toBe("http://b.test/api/status");
    expect(byKey.devdash.url).toBe("http://dd.test/api/status");
    expect(byKey.github.url).toBe("http://gh.test/stats/weekly.json");
  });
});
