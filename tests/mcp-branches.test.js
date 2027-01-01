// @vitest-environment node
import { describe, it, expect } from "vitest";
import { openDb, listScreens } from "../src/lib/server/db.js";
import { RotationEngine } from "../src/lib/server/rotation.js";
import {
  callTool,
  handleRpcBody,
  handleRpcMessage,
} from "../src/lib/server/mcp.js";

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
      sources: [
        { key: "deepseek", label: "DeepSeek", ok: true, ageSeconds: 3 },
      ],
      values: { "ds.spent": 1 },
      mqttConnected: true,
    }),
    pushMessage: async (o) => {
      pushed.push(o);
      return { ok: true };
    },
  };
}

const rpc = (rt, msg) => handleRpcMessage(rt, msg);

describe("MCP JSON-RPC edge cases", () => {
  it("rejects malformed requests and unknown methods", async () => {
    const rt = makeRuntime();
    expect((await rpc(rt, null)).error.code).toBe(-32600);
    expect((await rpc(rt, { jsonrpc: "1.0", method: "ping" })).error.code).toBe(
      -32600,
    );
    expect((await rpc(rt, { jsonrpc: "2.0" })).error.code).toBe(-32600);
    expect(
      (await rpc(rt, { jsonrpc: "2.0", id: 1, method: "nope" })).error.code,
    ).toBe(-32601);
  });

  it("answers ping, drops notifications, and defaults the protocol version", async () => {
    const rt = makeRuntime();
    expect(await rpc(rt, { jsonrpc: "2.0", method: "ping" })).toBeNull();
    expect(
      (await rpc(rt, { jsonrpc: "2.0", id: 1, method: "ping" })).result,
    ).toEqual({});
    const init = await rpc(rt, {
      jsonrpc: "2.0",
      id: 2,
      method: "initialize",
      params: { protocolVersion: "1999-01-01" },
    });
    expect(init.result.protocolVersion).toBeTruthy();
    expect(
      await rpc(rt, {
        jsonrpc: "2.0",
        method: "initialize",
        params: { protocolVersion: "2025-03-26" },
      }),
    ).toBeNull();
    expect(await rpc(rt, { jsonrpc: "2.0", method: "tools/list" })).toBeNull();
    expect(
      await rpc(rt, {
        jsonrpc: "2.0",
        method: "tools/call",
        params: { name: "get_status" },
      }),
    ).toBeNull();
    expect(
      await rpc(rt, { jsonrpc: "2.0", method: "notifications/cancelled" }),
    ).toBeNull();
    expect(
      await rpc(rt, {
        jsonrpc: "2.0",
        id: 9,
        method: "tools/call",
        params: {},
      }).then((r) => r.error.code),
    ).toBe(-32602);
  });

  it("turns thrown tool errors into isError results", async () => {
    const rt = makeRuntime();
    const missing = await rpc(rt, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "show_screen", arguments: { name: "Nope" } },
    });
    expect(missing.result.isError).toBe(true);
    expect(JSON.parse(missing.result.content[0].text)).toEqual({
      error: "screen not found",
    });
    const noMessage = await rpc(rt, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "push_message", arguments: {} },
    });
    expect(noMessage.result.isError).toBe(true);
  });

  it("handles batches, including all-notification batches", async () => {
    const rt = makeRuntime();
    const batch = await handleRpcBody(rt, [
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { jsonrpc: "2.0", method: "notifications/initialized" },
    ]);
    expect(batch).toHaveLength(1);
    expect(batch[0].id).toBe(1);
    expect(
      await handleRpcBody(rt, [
        { jsonrpc: "2.0", method: "notifications/initialized" },
      ]),
    ).toBeNull();
    const single = await handleRpcBody(rt, {
      jsonrpc: "2.0",
      id: 2,
      method: "ping",
    });
    expect(single.id).toBe(2);
  });
});

describe("MCP tool arguments", () => {
  it("show_screen accepts an id and pauses rotation, set_rotation resumes", async () => {
    const rt = makeRuntime();
    await callTool(rt, "set_rotation", { paused: true, pause_seconds: 5 });
    expect(rt.engine.getStatus().paused).toBe(true);
    const screens = listScreens(rt.db);
    const byId = await callTool(rt, "show_screen", { id: screens[2].id });
    expect(byId.showing.name).toBe(screens[2].name);
    await callTool(rt, "set_rotation", { paused: true });
    await callTool(rt, "set_rotation", { paused: false });
    expect(rt.engine.getStatus().paused).toBe(false);
  });

  it("set_rotation reorders by id and by name, keeping the rest", async () => {
    const rt = makeRuntime();
    const before = listScreens(rt.db);
    const last = before[before.length - 1];
    await callTool(rt, "set_rotation", {
      order: [last.id, "deepseek"],
    });
    const after = listScreens(rt.db).map((s) => s.name);
    expect(after[0]).toBe(last.name);
    expect(after[1]).toBe("DeepSeek");
    await expect(
      callTool(rt, "set_rotation", { order: ["Not A Screen"] }),
    ).rejects.toThrow(/unknown screen/);
  });

  it("set_rotation patches enabled/dwell and rejects unknown screens", async () => {
    const rt = makeRuntime();
    await callTool(rt, "set_rotation", {
      screens: [{ name: "Buildkite", dwell_seconds: 12.6, enabled: true }],
    });
    const bk = listScreens(rt.db).find((s) => s.name === "Buildkite");
    expect(bk.dwell_seconds).toBe(13);
    expect(Boolean(bk.enabled)).toBe(true);
    await expect(
      callTool(rt, "set_rotation", { screens: [{ name: "Ghost" }] }),
    ).rejects.toThrow(/screen not found: Ghost/);
  });

  it("get_status summarises sources and values", async () => {
    const rt = makeRuntime();
    const st = await callTool(rt, "get_status", {});
    expect(st.mqttConnected).toBe(true);
    expect(st.sources[0]).toMatchObject({ key: "deepseek", ok: true });
    expect(st.values).toEqual({ "ds.spent": 1 });
  });

  it("push_message passes the full options through", async () => {
    const rt = makeRuntime();
    await callTool(rt, "push_message", {
      message: "Build failed",
      duration: 10,
      color: "#ff0000",
      sound: true,
      animation: "Lighthouse",
    });
    expect(rt.pushed[0]).toMatchObject({
      message: "Build failed",
      duration: 10,
      animation: "Lighthouse",
    });
  });

  it("throws for an unknown tool name", async () => {
    await expect(callTool(makeRuntime(), "nope", {})).rejects.toThrow(
      /unknown tool: nope/,
    );
  });
});
