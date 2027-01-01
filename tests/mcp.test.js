// @vitest-environment node
import { describe, it, expect } from "vitest";
import { openDb, listScreens } from "../src/lib/server/db.js";
import { RotationEngine } from "../src/lib/server/rotation.js";
import { handleRpcMessage, callTool } from "../src/lib/server/mcp.js";
import {
  pixelTopics,
  notifyPayload,
  screenFileName,
} from "../src/lib/server/pixel.js";

function makeRuntime() {
  const db = openDb(":memory:");
  const pushed = [];
  const engine = new RotationEngine({
    getScreens: () => listScreens(db),
    logger: { warn() {}, error() {} },
  });
  return {
    db,
    engine,
    pushed,
    snapshot: () => ({
      status: engine.getStatus(),
      screens: listScreens(db),
      sources: [],
      values: {},
      mqttConnected: false,
    }),
    pushMessage: async (o) => {
      pushed.push(o);
      return { ok: true };
    },
  };
}
describe("MCP JSON-RPC", () => {
  it("initialize and tools/list", async () => {
    const rt = makeRuntime();
    const init = await handleRpcMessage(rt, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26" },
    });
    expect(init.result.protocolVersion).toBe("2025-03-26");
    expect(init.result.capabilities.tools).toBeTruthy();
    expect(
      await handleRpcMessage(rt, {
        jsonrpc: "2.0",
        method: "notifications/initialized",
      }),
    ).toBeNull();
    const list = await handleRpcMessage(rt, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    expect(list.result.tools.map((t) => t.name)).toEqual([
      "list_screens",
      "show_screen",
      "step_screen",
      "push_message",
      "set_rotation",
      "get_status",
    ]);
  });
  it("calls tools", async () => {
    const rt = makeRuntime();
    const res = await handleRpcMessage(rt, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "list_screens", arguments: {} },
    });
    expect(res.result.isError).toBe(false);
    expect(JSON.parse(res.result.content[0].text).screens.length).toBe(9);
    await callTool(rt, "set_rotation", {
      screens: [{ name: "Backup", dwell_seconds: 30, enabled: false }],
      order: ["Backup", "DeepSeek"],
    });
    const screens = listScreens(rt.db);
    expect(screens[0].name).toBe("Backup");
    expect(screens[0].dwell_seconds).toBe(30);
    expect(Boolean(screens.find((s) => s.name === "Backup").enabled)).toBe(
      false,
    );
    await callTool(rt, "show_screen", { name: "DeepSeek" });
    expect(rt.engine.getStatus().showing.name).toBe("DeepSeek");
    await callTool(rt, "push_message", { message: "hi" });
    expect(rt.pushed[0].message).toBe("hi");
    const st = await callTool(rt, "get_status", {});
    expect(st.sources).toEqual([]);
  });
  it("reports unknown tools as tool errors", async () => {
    const rt = makeRuntime();
    const res = await handleRpcMessage(rt, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "nope", arguments: {} },
    });
    expect(res.error.code).toBe(-32602);
  });
});
describe("pixel helpers", () => {
  it("builds topics and payloads", () => {
    expect(pixelTopics("pixel2mqtt/pixel").notify).toBe(
      "pixel2mqtt/pixel/notify/set",
    );
    expect(JSON.parse(notifyPayload({ message: "HI", duration: 5 }))).toEqual({
      message: "HI",
      duration: 5,
    });
    expect(screenFileName("Deep Seek!")).toBe("Deep_Seek");
  });
});
