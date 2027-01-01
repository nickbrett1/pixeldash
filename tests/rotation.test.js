// @vitest-environment node
import { describe, it, expect } from "vitest";
import { RotationEngine } from "../src/lib/server/rotation.js";

function makeScreens() {
  return [
    {
      id: 1,
      name: "A",
      title: "A",
      kind: "scr",
      scr: "x",
      animation: null,
      dwell_seconds: 10,
      enabled: 1,
    },
    {
      id: 2,
      name: "B",
      title: "B",
      kind: "animation",
      animation: "Lighthouse",
      dwell_seconds: 20,
      enabled: 1,
    },
    {
      id: 3,
      name: "C",
      title: "C",
      kind: "scr",
      scr: "y",
      animation: null,
      dwell_seconds: 15,
      enabled: 0,
    },
  ];
}
function makeEngine(nowRef) {
  const published = [];
  const shown = [];
  const engine = new RotationEngine({
    getScreens: () => makeScreens(),
    getValues: () => ({ "ds.spent": 1 }),
    publishValues: (v) => published.push(v),
    showScreen: (s) => shown.push(["scr", s.name]),
    showAnimation: (s) => shown.push(["animation", s.animation]),
    now: () => nowRef.t,
    manualPauseMs: 60000,
    logger: { warn: () => {}, error: () => {} },
  });
  return { engine, published, shown };
}
describe("RotationEngine", () => {
  it("shows the first enabled screen and publishes values before showing", async () => {
    const nowRef = { t: 1000 };
    const { engine, published, shown } = makeEngine(nowRef);
    await engine.tick();
    expect(engine.getStatus().showing.name).toBe("A");
    expect(published.length).toBe(1);
    expect(shown).toEqual([["scr", "A"]]);
  });
  it("advances after dwell seconds and skips disabled screens", async () => {
    const nowRef = { t: 0 };
    const { engine, shown } = makeEngine(nowRef);
    await engine.tick();
    await engine.tick(9000);
    expect(engine.getStatus().showing.name).toBe("A");
    await engine.tick(10000);
    expect(engine.getStatus().showing.name).toBe("B");
    expect(shown[1]).toEqual(["animation", "Lighthouse"]);
    expect(engine.getStatus().showing.name).not.toBe("C");
    await engine.tick(30000);
    expect(engine.getStatus().showing.name).toBe("A");
  });
  it("manual next pauses rotation for 60s", async () => {
    const nowRef = { t: 0 };
    const { engine } = makeEngine(nowRef);
    await engine.tick();
    await engine.next();
    expect(engine.getStatus(0).showing.name).toBe("B");
    expect(engine.getStatus(0).paused).toBe(true);
    expect(engine.getStatus(50000).pausedRemainingSeconds).toBe(10);
    await engine.tick(20000);
    expect(engine.getStatus(20000).showing.name).toBe("B");
  });
  it("pause and resume commands work and handleCommand routes", async () => {
    const nowRef = { t: 0 };
    const { engine } = makeEngine(nowRef);
    await engine.tick();
    expect(await engine.handleCommand("pause")).toEqual({
      ok: true,
      action: "pause",
    });
    expect(engine.getStatus(1000).paused).toBe(true);
    expect(await engine.handleCommand("resume")).toEqual({
      ok: true,
      action: "resume",
    });
    expect(engine.getStatus(1000).paused).toBe(false);
    expect((await engine.handleCommand("show B")).screen).toBe("B");
    expect((await engine.handleCommand("show nope")).ok).toBe(false);
    expect((await engine.handleCommand("bogus")).ok).toBe(false);
  });
  it("clock-scene screens go through showAnimation like animations", async () => {
    const shown = [];
    const engine = new RotationEngine({
      getScreens: () => [
        {
          id: 9,
          name: "Lighthouse",
          title: "Lighthouse clock",
          kind: "clock",
          animation: "Lighthouse",
          dwell_seconds: 20,
          enabled: 1,
        },
      ],
      showScreen: (s) => shown.push(["scr", s.name]),
      showAnimation: (s) => shown.push(["clock", s.animation]),
      now: () => 0,
      logger: { warn: () => {}, error: () => {} },
    });
    await engine.tick();
    expect(shown).toEqual([["clock", "Lighthouse"]]);
  });
  it("prev wraps around", async () => {
    const nowRef = { t: 0 };
    const { engine } = makeEngine(nowRef);
    await engine.tick();
    await engine.prev();
    expect(engine.getStatus().showing.name).toBe("B");
  });
});
