// Panel protocol helpers: upload .scr screens over pixel2mqtt's HTTP API and
// publish the MQTT commands pixel2mqtt understands.
import { createHash } from "node:crypto";

/**
 * Screen names become file names on the panel; keep them to a safe charset.
 * @param {string} name
 */
export function screenFileName(name) {
  const clean = String(name)
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return (clean || "Screen").slice(0, 40);
}

/**
 * PUT a .scr screen layout to pixel2mqtt.
 * @param {{ scr: string, name: string }} screen
 * @param {{ pixel2mqttUrl: string, displayId: string, fetchImpl?: typeof fetch, timeoutMs?: number }} opts
 * @returns {Promise<{ name: string, hash: string }>}
 */
export async function uploadScreen(screen, opts) {
  const fetchImpl = opts.fetchImpl || fetch;
  const base = opts.pixel2mqttUrl.replace(/\/$/, "");
  const fileName = screenFileName(screen.name);
  const url = `${base}/api/displays/${encodeURIComponent(opts.displayId)}/screens/${encodeURIComponent(fileName)}`;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error("upload timeout")),
    opts.timeoutMs ?? 8000,
  );
  try {
    const res = await fetchImpl(url, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        scr: screen.scr,
        bindings: [],
        group: null,
        controls: [],
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `screen upload failed: HTTP ${res.status} ${detail.slice(0, 120)}`,
      );
    }
  } finally {
    clearTimeout(timer);
  }
  const hash = createHash("sha256")
    .update(screen.scr)
    .digest("hex")
    .slice(0, 16);
  return { name: fileName, hash };
}

/**
 * MQTT payloads for the panel, matching pixel2mqtt's topic contract.
 * @param {string} pixelTopic e.g. pixel2mqtt/pixel
 */
export function pixelTopics(pixelTopic) {
  const base = pixelTopic.replace(/\/$/, "");
  return {
    values: `${base}/values/set`,
    screen: `${base}/screen/set`,
    animation: `${base}/animation/set`,
    // pixeld's clock mode with a clock-scene style (e.g. "Lighthouse") draws
    // HH:MM over that scene natively; `clock_style/set` also switches to it.
    clockStyle: `${base}/clock_style/set`,
    mode: `${base}/mode/set`,
    text: `${base}/text/set`,
    notify: `${base}/notify/set`,
    // pixel2mqtt forwards <topic>/brightness/set to the panel; payload is the
    // percentage as a plain number string (0-100).
    brightness: `${base}/brightness/set`,
  };
}

/**
 * Build the notify payload for push_message. pixel2mqtt accepts a plain string
 * or JSON {message, duration, color, sound, animation}.
 * @param {{ message: string, duration?: number, color?: string, sound?: boolean, animation?: string }} opts
 */
export function notifyPayload(opts) {
  /** @type {Record<string, unknown>} */
  const payload = { message: String(opts.message).slice(0, 200) };
  if (opts.duration !== undefined) payload.duration = Number(opts.duration);
  if (opts.color) payload.color = String(opts.color);
  if (opts.sound !== undefined) payload.sound = Boolean(opts.sound);
  if (opts.animation) payload.animation = String(opts.animation);
  return JSON.stringify(payload);
}
