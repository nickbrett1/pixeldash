// @vitest-environment node
import { describe, it, expect, afterEach } from "vitest";
import {
  openDb,
  listScreens,
  getManualPauseSeconds,
  setManualPauseSeconds,
  DEFAULT_MANUAL_PAUSE_SECONDS,
} from "../src/lib/server/db.js";
import { RotationEngine } from "../src/lib/server/rotation.js";
import { callTool } from "../src/lib/server/mcp.js";
import {
  POST as stepPost,
  GET as stepGet,
} from "../src/routes/api/step/[direction]/+server.js";
import {
  GET as settingsGet,
  POST as settingsPost,
  PATCH as settingsPatch,
} from "../src/routes/api/settings/+server.js";

function makeRuntime(pauseRef = { seconds: 30 }) {
  const db = openDb(":memory:");
  const engine = new RotationEngine({
    getScreens: () => listScreens(db),
    getManualPauseMs: () => pauseRef.seconds * 1000,
    logger: { warn() {}, error() {} },
  });
  return {
    started: true,
    db,
    engine,
    snapshot: () => ({
      status: engine.getStatus(),
      screens: listScreens(db),
      sources: [],
      values: {},
      mqttConnected: false,
    }),
    pauseRef,
  };
}

afterEach(() => {
  delete globalThis.__pixeldashRuntime;
});

describe("manual pause setting", () => {
  it("defaults to 30s and persists a valid value", () => {
    const db = openDb(":memory:");
    expect(DEFAULT_MANUAL_PAUSE_SECONDS).toBe(30);
    expect(getManualPauseSeconds(db)).toBe(30);
    expect(setManualPauseSeconds(db, 45)).toBe(45);
    expect(getManualPauseSeconds(db)).toBe(45);
    expect(() => setManualPauseSeconds(db, 0)).toThrow();
    expect(() => setManualPauseSeconds(db, "x")).toThrow();
    expect(() => setManualPauseSeconds(db, 99999)).toThrow();
    expect(getManualPauseSeconds(db)).toBe(45);
  });

  it("RotationEngine honours a dynamic pause getter", async () => {
    const pauseRef = { seconds: 30 };
    const rt = makeRuntime(pauseRef);
    rt.engine.now = () => 0;
    await rt.engine.tick(0);
    await rt.engine.next();
    expect(rt.engine.getStatus(0).paused).toBe(true);
    expect(rt.engine.getStatus(1000).pausedRemainingSeconds).toBe(29);
    expect(rt.engine.getStatus(0).manualPauseSeconds).toBe(30);
    pauseRef.seconds = 10;
    await rt.engine.prev();
    expect(rt.engine.getStatus(0).manualPauseSeconds).toBe(10);
    expect(rt.engine.getStatus(1000).pausedRemainingSeconds).toBe(9);
  });

  it("falls back to manualPauseMs when the getter returns junk", async () => {
    const db = openDb(":memory:");
    const engine = new RotationEngine({
      getScreens: () => listScreens(db),
      getManualPauseMs: () => NaN,
      manualPauseMs: 5000,
      logger: { warn() {}, error() {} },
    });
    expect(engine.manualPauseDuration()).toBe(5000);
  });
});

describe("pedal step: rotation order + disabled screens", () => {
  it("steps next/prev over enabled screens in sort order only", async () => {
    const rt = makeRuntime();
    // Disable DeepSeek so stepping skips it.
    const screens = listScreens(rt.db);
    const ds = screens.find((s) => s.name === "DeepSeek");
    rt.db.prepare("UPDATE screens SET enabled = 0 WHERE id = ?").run(ds.id);
    await rt.engine.tick(0);
    expect(rt.engine.getStatus(0).showing.name).toBe("Lighthouse");
    await rt.engine.next();
    expect(rt.engine.getStatus(0).showing.name).toBe("Buildkite");
    await rt.engine.prev();
    expect(rt.engine.getStatus(0).showing.name).toBe("Lighthouse");
    // Wrapping backwards goes to the last enabled screen.
    await rt.engine.prev();
    const last = rt.engine.getStatus(0).showing.name;
    expect(last).not.toBe("DeepSeek");
  });

  it("MCP step_screen steps and rejects bad input", async () => {
    const rt = makeRuntime();
    await rt.engine.tick(0);
    const res = await callTool(rt, "step_screen", { direction: "next" });
    expect(res.ok).toBe(true);
    expect(res.showing.name).toBe("DeepSeek");
    const back = await callTool(rt, "step_screen", { direction: "prev" });
    expect(back.showing.name).toBe("Lighthouse");
    await expect(
      callTool(rt, "step_screen", { direction: "sideways" }),
    ).rejects.toThrow();
  });

  it("returns null from step when nothing is enabled", async () => {
    const rt = makeRuntime();
    rt.db.prepare("UPDATE screens SET enabled = 0").run();
    expect(await rt.engine.next()).toBeNull();
    expect(await rt.engine.prev()).toBeNull();
  });
});

describe("HTTP step + settings routes", () => {
  it("POST /api/step/next and /prev step the panel", async () => {
    const rt = makeRuntime();
    globalThis.__pixeldashRuntime = rt;
    await rt.engine.tick(0);
    const next = await stepPost({ params: { direction: "next" } });
    expect(next.status).toBe(200);
    const body = await next.json();
    expect(body.ok).toBe(true);
    expect(body.showing.name).toBe("DeepSeek");
    expect(body.status.paused).toBe(true);
    const prev = await stepPost({ params: { direction: "prev" } });
    expect(prev.status).toBe(200);
    expect((await prev.json()).showing.name).toBe("Lighthouse");
    const bad = await stepPost({ params: { direction: "up" } });
    expect(bad.status).toBe(400);
    expect(stepGet().status).toBe(405);
  });

  it("POST /api/step returns 409 when no screens are enabled", async () => {
    const rt = makeRuntime();
    globalThis.__pixeldashRuntime = rt;
    rt.db.prepare("UPDATE screens SET enabled = 0").run();
    const res = await stepPost({ params: { direction: "next" } });
    expect(res.status).toBe(409);
  });

  it("GET/PATCH/POST /api/settings manage the manual pause", async () => {
    const rt = makeRuntime();
    globalThis.__pixeldashRuntime = rt;
    expect((await (await settingsGet()).json()).manualPauseSeconds).toBe(30);
    const patched = await settingsPatch({
      request: new Request("http://x/api/settings", {
        method: "PATCH",
        body: JSON.stringify({ manualPauseSeconds: 20 }),
      }),
    });
    expect(patched.status).toBe(200);
    expect((await patched.json()).manualPauseSeconds).toBe(20);
    expect(getManualPauseSeconds(rt.db)).toBe(20);
    const posted = await settingsPost({
      request: new Request("http://x/api/settings", {
        method: "POST",
        body: JSON.stringify({ manualPauseSeconds: 9000 }),
      }),
    });
    expect(posted.status).toBe(400);
    const missing = await settingsPost({
      request: new Request("http://x/api/settings", {
        method: "POST",
        body: JSON.stringify({}),
      }),
    });
    expect(missing.status).toBe(400);
    const badJson = await settingsPatch({
      request: new Request("http://x/api/settings", {
        method: "PATCH",
        body: "not json",
      }),
    });
    expect(badJson.status).toBe(400);
  });
});
