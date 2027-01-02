// Minimal MCP (Model Context Protocol) server over Streamable HTTP JSON-RPC.
// Stateless: one POST carries a JSON-RPC request and returns a JSON-RPC
// response, which is what MCPHub's streamable-http client expects.
import {
  listScreens,
  updateScreen,
  reorderScreens,
  getScreenByName,
} from "./db.js";

export const SERVER_INFO = { name: "pixeldash", version: "1.0.0" };
export const SUPPORTED_PROTOCOL_VERSIONS = [
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
];

export const TOOLS = [
  {
    name: "list_screens",
    description:
      "List the configured pixeldash screens in rotation order with dwell time and enabled state.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "show_screen",
    description:
      "Show a screen on the pixel panel now (by name or id). Pauses automatic rotation briefly (manual pause setting, default 30s).",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: 'Screen name, e.g. "DeepSeek"' },
        id: { type: "number", description: "Screen id (alternative to name)" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "step_screen",
    description:
      "Step to the next or previous enabled screen in rotation order (same action as the pedal). Pauses automatic rotation briefly, then resumes.",
    inputSchema: {
      type: "object",
      properties: {
        direction: {
          type: "string",
          enum: ["next", "prev"],
          description: "Step direction (default next)",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "push_message",
    description:
      "Push a message notification to the pixel panel (pixel2mqtt notify/set).",
    inputSchema: {
      type: "object",
      properties: {
        message: {
          type: "string",
          description: "Message text (max 200 chars)",
        },
        duration: {
          type: "number",
          description: "Seconds to show the notification",
        },
        color: { type: "string", description: "Text colour as #rrggbb" },
        sound: { type: "boolean", description: "Play a sound" },
        animation: {
          type: "string",
          description: "Animation name to play with the message",
        },
      },
      required: ["message"],
      additionalProperties: false,
    },
  },
  {
    name: "set_rotation",
    description:
      "Update rotation settings: reorder screens, enable/disable screens, change dwell seconds, or pause/resume rotation.",
    inputSchema: {
      type: "object",
      properties: {
        order: {
          type: "array",
          description: "Full screen order as names or ids",
          items: { type: ["string", "number"] },
        },
        screens: {
          type: "array",
          description: "Per-screen updates",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              id: { type: "number" },
              enabled: { type: "boolean" },
              dwell_seconds: { type: "number" },
            },
          },
        },
        paused: {
          type: "boolean",
          description: "true pauses rotation, false resumes it",
        },
        pause_seconds: {
          type: "number",
          description: "Pause duration when paused=true",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "set_brightness",
    description:
      "Control panel brightness (0-100). A manual brightness change overrides the auto-dim schedule until the next day/night boundary; pass manual:false to clear the override so the schedule resumes. Schedule fields update the day/night auto-dim config (levels and HH:MM times, server local time).",
    inputSchema: {
      type: "object",
      properties: {
        brightness: {
          type: "number",
          minimum: 0,
          maximum: 100,
          description: "Panel brightness percentage 0-100",
        },
        manual: {
          type: "boolean",
          description:
            "true (default) holds the value until the next schedule boundary; false clears any override and lets the schedule take over",
        },
        autoDim: {
          type: "boolean",
          description: "Enable or disable the day/night auto-dim schedule",
        },
        dayBrightness: {
          type: "number",
          minimum: 0,
          maximum: 100,
          description: "Daytime brightness percentage (default 100)",
        },
        nightBrightness: {
          type: "number",
          minimum: 0,
          maximum: 100,
          description: "Night-time brightness percentage (default 30)",
        },
        dayStart: {
          type: "string",
          description: "When daytime starts, HH:MM (default 07:00)",
        },
        nightStart: {
          type: "string",
          description: "When night-time starts, HH:MM (default 20:00)",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_status",
    description:
      "Get what is showing on the panel, time to next switch, data source freshness, and current values.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
];

/** @param {any} id @param {any} result */
function ok(id, result) {
  return { jsonrpc: "2.0", id, result };
}

/** @param {any} id @param {number} code @param {string} message @param {unknown} [data] */
function fail(id, code, message, data) {
  return {
    jsonrpc: "2.0",
    id,
    error: data === undefined ? { code, message } : { code, message, data },
  };
}

/**
 * Normalize a name/id argument to a screen row.
 * @param {any} runtime
 * @param {Record<string, any>} args
 */
function findScreen(runtime, args) {
  if (typeof args.id === "number") {
    return listScreens(runtime.db).find((s) => s.id === args.id) || null;
  }
  if (typeof args.name === "string")
    return getScreenByName(runtime.db, args.name.trim());
  return null;
}

/**
 * Run a tool call against the runtime.
 * @param {any} runtime
 * @param {string} name
 * @param {Record<string, any>} args
 */
export async function callTool(runtime, name, args = {}) {
  switch (name) {
    case "list_screens": {
      const screens = listScreens(runtime.db).map((s) => ({
        id: s.id,
        name: s.name,
        title: s.title,
        kind: s.kind,
        animation: s.animation,
        dwell_seconds: s.dwell_seconds,
        sort_order: s.sort_order,
        enabled: Boolean(s.enabled),
      }));
      return { screens };
    }
    case "show_screen": {
      const screen = findScreen(runtime, args);
      if (!screen) throw new Error("screen not found");
      await runtime.engine.showById(screen.id, { manual: true });
      return { ok: true, showing: runtime.engine.getStatus().showing };
    }
    case "step_screen": {
      const direction = String(args.direction || "next").toLowerCase();
      if (direction !== "next" && direction !== "prev") {
        throw new Error("direction must be next or prev");
      }
      const screen =
        direction === "prev"
          ? await runtime.engine.prev()
          : await runtime.engine.next();
      if (!screen) throw new Error("no enabled screens");
      const status = runtime.engine.getStatus();
      return {
        ok: true,
        direction,
        showing: status.showing,
        status,
      };
    }
    case "push_message": {
      if (!args.message || typeof args.message !== "string") {
        throw new Error("message is required");
      }
      return await runtime.pushMessage(args);
    }
    case "set_rotation": {
      if (Array.isArray(args.order)) {
        const all = listScreens(runtime.db);
        const resolved = args.order.map((ref) => {
          if (typeof ref === "number") return all.find((s) => s.id === ref)?.id;
          const match = all.find(
            (s) => s.name.toLowerCase() === String(ref).trim().toLowerCase(),
          );
          return match?.id;
        });
        if (resolved.some((id) => id === undefined)) {
          throw new Error("order contains an unknown screen");
        }
        const seen = new Set(resolved);
        const rest = all.filter((s) => !seen.has(s.id)).map((s) => s.id);
        reorderScreens(runtime.db, [
          .../** @type {number[]} */ (resolved),
          ...rest,
        ]);
      }
      if (Array.isArray(args.screens)) {
        for (const patch of args.screens) {
          const screen = findScreen(runtime, patch);
          if (!screen)
            throw new Error(`screen not found: ${patch.name ?? patch.id}`);
          /** @type {any} */
          const update = {};
          if (typeof patch.enabled === "boolean")
            update.enabled = patch.enabled;
          if (
            typeof patch.dwell_seconds === "number" &&
            patch.dwell_seconds > 0
          ) {
            update.dwell_seconds = Math.round(patch.dwell_seconds);
          }
          updateScreen(runtime.db, screen.id, update);
        }
      }
      if (args.paused === true) {
        runtime.engine.pause(
          typeof args.pause_seconds === "number" && args.pause_seconds > 0
            ? args.pause_seconds * 1000
            : undefined,
        );
      } else if (args.paused === false) {
        runtime.engine.resume();
      }
      return { ok: true, status: runtime.engine.getStatus() };
    }
    case "set_brightness": {
      const scheduleFields = [
        "autoDim",
        "dayBrightness",
        "nightBrightness",
        "dayStart",
        "nightStart",
      ];
      /** @type {Record<string, any>} */
      const patch = {};
      for (const key of scheduleFields) {
        if (args[key] !== undefined) patch[key] = args[key];
      }
      if (Object.keys(patch).length > 0) {
        runtime.setBrightnessConfig(patch);
      }
      if (args.brightness !== undefined) {
        runtime.setBrightness(args.brightness, {
          manual: args.manual !== false,
        });
      } else if (args.manual === false) {
        // Clearing the override on its own: let the schedule take over.
        runtime.clearBrightnessOverride();
      } else if (Object.keys(patch).length === 0) {
        throw new Error(
          "brightness, manual:false or a schedule field is required",
        );
      }
      return runtime.brightnessState();
    }
    case "get_status": {
      const snap = runtime.snapshot();
      return {
        showing: snap.status?.showing ?? null,
        nextSwitchAt: snap.status?.nextSwitchAt ?? null,
        secondsToNext: snap.status?.secondsToNext ?? null,
        paused: snap.status?.paused ?? false,
        pausedRemainingSeconds: snap.status?.pausedRemainingSeconds ?? 0,
        manualPauseSeconds: snap.status?.manualPauseSeconds ?? null,
        brightness: snap.brightness ?? null,
        mqttConnected: snap.mqttConnected,
        screens: snap.screens.map((/** @type {any} */ s) => ({
          id: s.id,
          name: s.name,
          enabled: Boolean(s.enabled),
          dwell_seconds: s.dwell_seconds,
          kind: s.kind,
        })),
        sources: snap.sources.map((/** @type {any} */ s) => ({
          key: s.key,
          label: s.label,
          ok: s.ok,
          ageSeconds: s.ageSeconds,
          lastError: s.lastError,
        })),
        values: snap.values,
      };
    }
    default:
      throw new Error(`unknown tool: ${name}`);
  }
}

/**
 * Handle one JSON-RPC message. Returns a response object, or null for
 * notifications (which have no reply).
 * @param {any} runtime
 * @param {any} msg
 */
export async function handleRpcMessage(runtime, msg) {
  if (
    !msg ||
    typeof msg !== "object" ||
    msg.jsonrpc !== "2.0" ||
    typeof msg.method !== "string"
  ) {
    return fail(msg?.id ?? null, -32600, "Invalid Request");
  }
  const isNotification = msg.id === undefined || msg.id === null;
  const { id, method, params } = msg;
  try {
    switch (method) {
      case "initialize": {
        const requested = params?.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
          ? requested
          : SUPPORTED_PROTOCOL_VERSIONS[0];
        if (isNotification) return null;
        return ok(id, {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions:
            "pixeldash controls a 52x32 pixel dashboard: list screens, show or step screens (next/prev), push a message, change rotation, read status.",
        });
      }
      case "notifications/initialized":
      case "notifications/cancelled":
        return null;
      case "ping":
        return isNotification ? null : ok(id, {});
      case "tools/list":
        if (isNotification) return null;
        return ok(id, { tools: TOOLS });
      case "tools/call": {
        if (isNotification) return null;
        const name = params?.name;
        const args = params?.arguments || {};
        if (typeof name !== "string")
          return fail(id, -32602, "Invalid params: tool name required");
        if (!TOOLS.some((t) => t.name === name)) {
          return fail(id, -32602, `Unknown tool: ${name}`);
        }
        try {
          const result = await callTool(runtime, name, args);
          return ok(id, {
            content: [{ type: "text", text: JSON.stringify(result) }],
            isError: false,
          });
        } catch (err) {
          return ok(id, {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  error: err instanceof Error ? err.message : String(err),
                }),
              },
            ],
            isError: true,
          });
        }
      }
      default:
        if (isNotification) return null;
        return fail(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    if (isNotification) return null;
    return fail(
      id,
      -32603,
      err instanceof Error ? err.message : "Internal error",
    );
  }
}

/**
 * Handle a parsed JSON body (single message or batch).
 * @param {any} runtime
 * @param {any} body
 */
export async function handleRpcBody(runtime, body) {
  if (Array.isArray(body)) {
    const responses = [];
    for (const msg of body) {
      const res = await handleRpcMessage(runtime, msg);
      if (res) responses.push(res);
    }
    return responses.length ? responses : null;
  }
  return handleRpcMessage(runtime, body);
}
