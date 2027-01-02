// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const publish = vi.fn();
const subscribe = vi.fn((_topic, _opts, cb) => cb && cb(null));
const end = vi.fn();
const handlers = new Map();

const fakeClient = {
  connected: true,
  publish,
  subscribe,
  end,
  on: vi.fn((event, fn) => {
    handlers.set(event, fn);
    return fakeClient;
  }),
};

vi.mock("mqtt", () => ({
  default: { connect: vi.fn(() => fakeClient) },
}));

const {
  initRuntime,
  getRuntime,
  resetRuntimeForTests,
  safePublish,
  loadDotEnv,
} = await import("../src/lib/server/runtime.js");
const { getBrightnessSettings } = await import("../src/lib/server/db.js");

let dir;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pixeldash-rt-"));
  publish.mockClear();
  subscribe.mockClear();
  end.mockClear();
  handlers.clear();
  fakeClient.connected = true;
  // SourceManager fetches on start; keep the test offline.
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("offline test"))),
  );
  process.env.MQTT_PASSWORD = "secret";
  process.env.DATABASE_PATH = join(dir, "rt.db");
  process.env.REFRESH_INTERVAL_MS = "1000000";
  process.env.PIXEL_TOPIC = "pixel2mqtt/pixel";
});

afterEach(() => {
  resetRuntimeForTests();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.MQTT_PASSWORD;
  delete process.env.DATABASE_PATH;
  delete process.env.REFRESH_INTERVAL_MS;
  delete process.env.PIXEL_TOPIC;
  rmSync(dir, { recursive: true, force: true });
});

describe("runtime helpers", () => {
  it("safePublish guards missing, disconnected and throwing clients", () => {
    expect(safePublish(null, "t", "p")).toBe(false);
    expect(safePublish({ connected: false, publish: vi.fn() }, "t", "p")).toBe(
      false,
    );
    const client = { connected: true, publish: vi.fn() };
    expect(safePublish(client, "t", "p")).toBe(true);
    expect(client.publish).toHaveBeenCalledWith("t", "p", {
      qos: 0,
      retain: false,
    });
    const broken = {
      connected: true,
      publish: () => {
        throw new Error("boom");
      },
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(safePublish(broken, "t", "p")).toBe(false);
    expect(warn).toHaveBeenCalled();
  });

  it("loadDotEnv reads a file and ignores malformed lines", () => {
    const file = join(dir, ".env");
    writeFileSync(
      file,
      '# comment\nPIXDASH_TEST_A=1\nPIXDASH_TEST_B="two"\nBADLINE\n=noname\n',
    );
    loadDotEnv(file);
    expect(process.env.PIXDASH_TEST_A).toBe("1");
    expect(process.env.PIXDASH_TEST_B).toBe("two");
    delete process.env.PIXDASH_TEST_A;
    delete process.env.PIXDASH_TEST_B;
    // missing file is a no-op
    expect(() => loadDotEnv(join(dir, "nope.env"))).not.toThrow();
  });
});

describe("runtime brightness and lifecycle", () => {
  it("starts with the default schedule and applies brightness over MQTT", () => {
    const runtime = initRuntime();
    expect(getRuntime()).toBe(runtime);
    expect(runtime.topics.brightness).toBe("pixel2mqtt/pixel/brightness/set");

    const state = runtime.brightnessState();
    expect(state.autoDim).toBe(true);
    expect(state.dayBrightness).toBe(100);
    expect(state.nightBrightness).toBe(30);
    expect(state.dayStart).toBe("07:00");
    expect(state.nightStart).toBe("20:00");
    expect(state.nextBoundary).toEqual(expect.any(String));

    // Manual change publishes and holds an override until the next boundary.
    const manual = runtime.setBrightness(80);
    expect(manual.ok).toBe(true);
    expect(manual.published).toBe(true);
    expect(manual.overrideActive).toBe(true);
    expect(publish).toHaveBeenCalledWith(
      "pixel2mqtt/pixel/brightness/set",
      "80",
      expect.objectContaining({ qos: 0 }),
    );

    // A tick during the override leaves things alone.
    const during = runtime.tickBrightness();
    expect(during.changed).toBe(false);
    expect(during.overrideActive).toBe(true);

    // Clearing the override on its own drops it and re-applies the schedule.
    const cleared = runtime.clearBrightnessOverride();
    expect(cleared.ok).toBe(true);
    expect(cleared.overrideActive).toBe(false);
    expect(getBrightnessSettings(runtime.db).overrideUntil).toBeNull();
    expect([cleared.dayBrightness, cleared.nightBrightness]).toContain(
      cleared.brightness,
    );

    // Put a manual override back so the next assertions still exercise it.
    runtime.setBrightness(80);

    // Non-manual (scheduled) change clears the override and applies the target.
    const scheduled = runtime.setBrightness(55, { manual: false });
    expect(scheduled.overrideActive).toBe(false);
    expect(getBrightnessSettings(runtime.db).overrideUntil).toBeNull();

    // Patching the schedule re-applies the scheduled level.
    const patched = runtime.setBrightnessConfig({
      autoDim: true,
      dayBrightness: 90,
      nightBrightness: 10,
      dayStart: "06:30",
      nightStart: "21:15",
    });
    expect(patched.dayBrightness).toBe(90);
    expect(patched.nightBrightness).toBe(10);
    expect(patched.dayStart).toBe("06:30");
    expect(patched.nightStart).toBe("21:15");
    expect([90, 10]).toContain(patched.brightness);

    // Turning auto-dim off keeps the manual value and drops any override.
    runtime.setBrightness(42);
    const off = runtime.setBrightnessConfig({ autoDim: false });
    expect(off.autoDim).toBe(false);
    expect(off.overrideActive).toBe(false);
    const afterOff = runtime.tickBrightness();
    expect(afterOff.changed).toBe(false);

    const snap = runtime.snapshot();
    expect(snap.brightness.autoDim).toBe(false);
    expect(snap.brightness.brightness).toBe(42);
    expect(snap.status).not.toBeNull();

    runtime.stop();
    expect(runtime.started).toBe(false);
    expect(end).toHaveBeenCalled();
  });

  it("re-publishes brightness when MQTT connects and handles commands", async () => {
    const runtime = initRuntime();
    const connect = handlers.get("connect");
    expect(connect).toBeTypeOf("function");
    connect();
    expect(subscribe).toHaveBeenCalledWith(
      "pixeldash/#",
      { qos: 0 },
      expect.any(Function),
    );
    expect(publish).toHaveBeenCalledWith(
      "pixel2mqtt/pixel/brightness/set",
      expect.any(String),
      expect.any(Object),
    );

    const message = handlers.get("message");
    expect(message).toBeTypeOf("function");
    message("pixeldash/command", Buffer.from(JSON.stringify({ type: "nope" })));
    message("pixeldash/pause", Buffer.from("x"));
    // let the handleCommand promise settle
    await new Promise((r) => setTimeout(r, 10));

    const push = await runtime.pushMessage({ message: "hello" });
    expect(push.ok).toBe(true);
    expect(push.topic).toBe("pixel2mqtt/pixel/notify/set");

    expect(await runtime.showByName("no-such-screen")).toBeNull();
    runtime.stop();
  });

  it("runs without MQTT when no password is set", () => {
    delete process.env.MQTT_PASSWORD;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const runtime = initRuntime();
    expect(runtime.mqttClient).toBeNull();
    const res = runtime.setBrightness(12);
    expect(res.published).toBe(false);
    expect(runtime.snapshot().mqttConnected).toBe(false);
    expect(warn).toHaveBeenCalled();
    runtime.stop();
  });
});
