import { randomUUID } from "node:crypto";
// Process-wide runtime for pixeldash: DB, sources, MQTT client, rotation engine.
// Guarded on globalThis so SvelteKit dev HMR does not start duplicate loops.
import { readFileSync, existsSync } from "node:fs";
import mqtt from "mqtt";
import {
  openDb,
  listScreens,
  getScreenByName,
  getManualPauseSeconds,
  getBrightnessSettings,
  updateBrightnessSettings,
  setStoredBrightness,
  setBrightnessOverrideUntil,
} from "./db.js";
import {
  brightnessDecision,
  nextBoundary,
  resolveSchedule,
  validateBrightness,
} from "./brightness.js";
import { SourceManager } from "./sources.js";
import { RotationEngine } from "./rotation.js";
import {
  uploadScreen,
  pixelTopics,
  notifyPayload,
  screenFileName,
} from "./pixel.js";
import { previewScr } from "./seed.js";

const RUNTIME_KEY = "__pixeldashRuntime";

/**
 * Minimal .env loader for local dev (`npm run dev`). Container deploys pass
 * real environment variables; anything already set wins.
 */
export function loadDotEnv(path = ".env") {
  if (!existsSync(path)) return;
  try {
    const text = readFileSync(path, "utf8");
    for (const rawLine of text.split("\n")) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let value = line.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = value;
    }
  } catch {
    // unreadable .env is not fatal
  }
}

function envConfig() {
  loadDotEnv();
  return {
    // eslint-disable-next-line sonarjs/no-hardcoded-ip -- LAN default; override with MQTT_HOST
    mqttHost: process.env.MQTT_HOST || "192.168.1.69",
    mqttPort: Number(process.env.MQTT_PORT || 1883),
    mqttUser: process.env.MQTT_USER || "pixeldash",
    mqttPassword: process.env.MQTT_PASSWORD || "",
    pixelTopic: process.env.PIXEL_TOPIC || "pixel2mqtt/pixel",
    databasePath: process.env.DATABASE_PATH || "./data/pixeldash.db",
    pixel2mqttUrl: process.env.PIXEL2MQTT_URL || "http://192.168.1.69:8466",
    displayId: process.env.PIXEL2MQTT_DISPLAY || "ccb85e6d1db7",
    refreshIntervalMs: Number(process.env.REFRESH_INTERVAL_MS || 30000),
  };
}

/**
 * Publish JSON to MQTT if connected; never throws.
 * @param {import('mqtt').MqttClient | null} client
 * @param {string} topic
 * @param {string} payload
 */
export function safePublish(client, topic, payload) {
  if (!client) return false;
  try {
    if (typeof client.connected === "boolean" && !client.connected)
      return false;
    client.publish(topic, payload, { qos: 0, retain: false });
    return true;
  } catch (err) {
    console.warn(
      "[mqtt] publish failed",
      err instanceof Error ? err.message : err,
    );
    return false;
  }
}

/**
 * Create and start the runtime. Idempotent.
 */
export function initRuntime() {
  const existing = /** @type {any} */ (globalThis)[RUNTIME_KEY];
  if (existing?.started) return existing;

  const cfg = envConfig();
  const db = openDb(cfg.databasePath);
  const topics = pixelTopics(cfg.pixelTopic);

  /** @type {import('mqtt').MqttClient | null} */
  let mqttClient = null;
  /** @type {RotationEngine | null} */
  let engine = null;

  const publishValues = (/** @type {Record<string, unknown>} */ values) => {
    if (!values || Object.keys(values).length === 0) return;
    safePublish(mqttClient, topics.values, JSON.stringify(values));
  };

  const sources = new SourceManager({
    db,
    env: process.env,
    intervalMs: cfg.refreshIntervalMs,
    onValues: publishValues,
  });

  engine = new RotationEngine({
    getScreens: () => listScreens(db),
    getValues: () => sources.getValues(),
    publishValues,
    getManualPauseMs: () => getManualPauseSeconds(db) * 1000,
    showScreen: async (screen) => {
      const scr = screen.scr;
      if (!scr) return;
      const fileName = screenFileName(screen.name);
      try {
        await uploadScreen(
          { ...screen, scr, name: screen.name },
          {
            pixel2mqttUrl: cfg.pixel2mqttUrl,
            displayId: cfg.displayId,
          },
        );
      } catch (err) {
        console.warn(
          "[pixel] screen upload failed",
          err instanceof Error ? err.message : String(err),
        );
      }
      // Even if the upload failed (panel may already have the file from an
      // earlier run), asking for the screen is still the right move.
      safePublish(mqttClient, topics.screen, fileName);
    },
    showAnimation: async (screen) => {
      if (!screen.animation) return;
      // Clock scenes run in pixeld's clock mode with clock_style set to the
      // scene label: the firmware then draws HH:MM over the animation.
      // `clock_style/set` switches to clock mode itself.
      if (screen.kind === "clock") {
        safePublish(mqttClient, topics.clockStyle, screen.animation);
      } else {
        safePublish(mqttClient, topics.animation, screen.animation);
      }
    },
  });

  // --- Brightness: persisted schedule + manual override, applied over MQTT ---
  /** @type {number | null} */
  let lastPublishedBrightness = null;
  /** @type {ReturnType<typeof setInterval> | null} */
  let brightnessTimer = null;

  const publishBrightness = (/** @type {number} */ value) =>
    safePublish(mqttClient, topics.brightness, String(value));

  function buildBrightnessState(now = Date.now()) {
    const settings = getBrightnessSettings(db);
    const sched = resolveSchedule(settings, new Date(now));
    const untilMs =
      settings.overrideUntil &&
      !Number.isNaN(Date.parse(settings.overrideUntil))
        ? Date.parse(settings.overrideUntil)
        : 0;
    const overrideActive = Boolean(untilMs && untilMs > now);
    return {
      brightness: settings.brightness ?? sched.target,
      lastApplied: settings.brightness,
      autoDim: settings.autoDim,
      dayBrightness: settings.dayBrightness,
      nightBrightness: settings.nightBrightness,
      dayStart: settings.dayStart,
      nightStart: settings.nightStart,
      period: sched.period,
      scheduleTarget: sched.target,
      overrideActive,
      overrideUntil: overrideActive ? settings.overrideUntil : null,
      nextBoundary: sched.nextBoundary.toISOString(),
    };
  }

  function tickBrightness(now = Date.now()) {
    const settings = getBrightnessSettings(db);
    const decision = brightnessDecision(settings, now);
    if (decision.clearOverride) setBrightnessOverrideUntil(db, null);
    if (!decision.apply)
      return { changed: false, ...buildBrightnessState(now) };
    let applied = settings.brightness;
    let changed = false;
    if (applied === null || applied !== decision.target) {
      applied = setStoredBrightness(
        db,
        /** @type {number} */ (decision.target),
      );
      changed = true;
    }
    if (lastPublishedBrightness !== applied) {
      if (publishBrightness(applied)) lastPublishedBrightness = applied;
    }
    return { changed, ...buildBrightnessState(now) };
  }

  /**
   * @param {unknown} value
   * @param {{ manual?: boolean }} [opts]
   */
  function setBrightnessNow(value, opts = {}) {
    const n = setStoredBrightness(db, validateBrightness(value));
    const manual = opts.manual !== false;
    const settings = getBrightnessSettings(db);
    if (manual && settings.autoDim) {
      // Manual change overrides the schedule until the next day/night boundary.
      setBrightnessOverrideUntil(
        db,
        nextBoundary(settings, new Date()).toISOString(),
      );
    } else {
      setBrightnessOverrideUntil(db, null);
    }
    const published = publishBrightness(n);
    if (published) lastPublishedBrightness = n;
    return { ok: true, published, ...buildBrightnessState() };
  }

  /** Clear any manual override and immediately re-apply the schedule. */
  function clearBrightnessOverrideNow() {
    setBrightnessOverrideUntil(db, null);
    tickBrightness();
    return { ok: true, ...buildBrightnessState() };
  }

  /**
   * @param {{ autoDim?: boolean, dayBrightness?: number, nightBrightness?: number, dayStart?: string, nightStart?: string }} patch
   */
  function setBrightnessConfigNow(patch) {
    updateBrightnessSettings(db, patch);
    const settings = getBrightnessSettings(db);
    if (!settings.autoDim) setBrightnessOverrideUntil(db, null);
    tickBrightness();
    return { ok: true, ...buildBrightnessState() };
  }

  // MQTT connection
  if (cfg.mqttPassword) {
    const url = `mqtt://${cfg.mqttHost}:${cfg.mqttPort}`;
    try {
      mqttClient = mqtt.connect(url, {
        username: cfg.mqttUser,
        password: cfg.mqttPassword,
        clientId: `pixeldash-${randomUUID().slice(0, 8)}`,
        reconnectPeriod: 5000,
        connectTimeout: 5000,
        clean: true,
      });
      mqttClient.on("connect", () => {
        console.log(`[mqtt] connected to ${url}`);
        mqttClient?.subscribe("pixeldash/#", { qos: 0 }, (err) => {
          if (err) console.warn("[mqtt] subscribe failed", err.message);
        });
        // Re-publish the current brightness after (re)connecting so the panel
        // cannot stay out of sync after a broker restart or reconnect.
        lastPublishedBrightness = null;
        try {
          tickBrightness();
        } catch (err) {
          console.warn("[brightness] tick failed on connect", err);
        }
      });
      mqttClient.on("message", (topic, payload) => {
        const text = payload.toString();
        if (topic === "pixeldash/command") {
          engine
            ?.handleCommand(text)
            .then((res) =>
              console.log(
                "[mqtt] command",
                JSON.stringify(text),
                "->",
                JSON.stringify(res),
              ),
            )
            .catch((err) => console.warn("[mqtt] command failed", err));
        }
      });
      mqttClient.on("error", (err) => {
        console.warn(
          "[mqtt] error",
          err instanceof Error ? err.message : String(err),
        );
      });
    } catch (err) {
      console.warn(
        "[mqtt] connect failed",
        err instanceof Error ? err.message : String(err),
      );
    }
  } else {
    console.warn("[mqtt] MQTT_PASSWORD is not set; running without MQTT");
  }

  const runtime = {
    config: cfg,
    db,
    sources,
    topics,
    engine,
    started: true,
    get mqttClient() {
      return mqttClient;
    },
    /** Full state snapshot for the web UI and MCP. */
    snapshot() {
      const now = Date.now();
      return {
        serverTime: new Date(now).toISOString(),
        status: engine ? engine.getStatus(now) : null,
        screens: listScreens(db).map((s) => ({ ...s, preview: previewScr(s) })),
        sources: sources.getStatus(now),
        values: sources.getValues(),
        mqttConnected: Boolean(mqttClient?.connected),
        brightness: buildBrightnessState(now),
        settings: { manualPauseSeconds: getManualPauseSeconds(db) },
      };
    },
    brightnessState(now = Date.now()) {
      return buildBrightnessState(now);
    },
    /**
     * Set brightness now; manual changes override the schedule until the next boundary.
     * @param {unknown} value
     * @param {{ manual?: boolean }} [opts]
     */
    setBrightness(value, opts = {}) {
      return setBrightnessNow(value, opts);
    },
    /**
     * Drop a manual override so the auto-dim schedule takes over again.
     */
    clearBrightnessOverride() {
      return clearBrightnessOverrideNow();
    },
    /**
     * Patch the auto-dim schedule config (day/night levels and times).
     * @param {{ autoDim?: boolean, dayBrightness?: number, nightBrightness?: number, dayStart?: string, nightStart?: string }} patch
     */
    setBrightnessConfig(patch) {
      return setBrightnessConfigNow(patch);
    },
    tickBrightness,
    /** @param {{ message: string, duration?: number, color?: string, sound?: boolean, animation?: string }} opts */
    async pushMessage(opts) {
      const payload = notifyPayload(opts);
      const ok = safePublish(mqttClient, topics.notify, payload);
      return { ok, topic: topics.notify, payload };
    },
    /** @param {string} name */
    async showByName(name) {
      const screen = getScreenByName(db, name);
      if (!screen) return null;
      return engine?.showById(screen.id, { manual: true });
    },
    stop() {
      engine?.stop();
      sources.stop();
      if (brightnessTimer) clearInterval(brightnessTimer);
      brightnessTimer = null;
      try {
        mqttClient?.end(true);
      } catch {
        // best effort
      }
      mqttClient = null;
      /** @type {any} */ (this).started = false;
    },
  };

  sources.start();
  engine.start(1000);
  // Pick up day/night boundaries and clear expired manual overrides. 15s is
  // fine-grained enough for minute-resolution schedule times.
  try {
    tickBrightness();
  } catch (err) {
    console.warn("[brightness] initial tick failed", err);
  }
  brightnessTimer = setInterval(() => {
    try {
      tickBrightness();
    } catch (err) {
      console.warn(
        "[brightness] tick failed",
        err instanceof Error ? err.message : err,
      );
    }
  }, 15000);
  brightnessTimer.unref?.();
  /** @type {any} */ (globalThis)[RUNTIME_KEY] = runtime;
  return runtime;
}

/** @returns {ReturnType<typeof initRuntime>} */
export function getRuntime() {
  return initRuntime();
}

/** For tests: forget the singleton without stopping process loops. */
export function resetRuntimeForTests() {
  const existing = /** @type {any} */ (globalThis)[RUNTIME_KEY];
  if (existing?.stop) existing.stop();
  delete (/** @type {any} */ (globalThis)[RUNTIME_KEY]);
}
