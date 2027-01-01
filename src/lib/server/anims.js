// Fetches a built-in .anim (and its optional .clock sidecar) from pixel2mqtt so
// the web UI can preview clock/animation screens with the real frames the
// panel plays, instead of a text placeholder.
import {
  parsePxa,
  parseClockSidecar,
  encodePreview,
} from "$lib/render/anim.js";

const CACHE_TTL_MS = 10 * 60 * 1000;
const FAILURE_TTL_MS = 15 * 1000;

/** @type {Map<string, { at: number, data: Uint8Array | null }>} */
const cache = new Map();

export function clearAnimationCache() {
  cache.clear();
}

/**
 * @typedef {{ pixel2mqttUrl: string, displayId: string, fetchImpl?: typeof fetch, timeoutMs?: number }} AnimFetchOpts
 */

/**
 * @param {string} url
 * @param {typeof fetch} fetchImpl
 * @param {number} timeoutMs
 */
async function fetchBytes(url, fetchImpl, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error("anim fetch timeout")),
    timeoutMs,
  );
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) return null;
    return new Uint8Array(await res.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch + encode a PXD1 preview for the named animation. Cached in memory;
 * a failure is cached briefly so the page does not retry on every refresh.
 * @param {string} name animation name without ".anim" (e.g. "Lighthouse")
 * @param {AnimFetchOpts} opts
 * @returns {Promise<Uint8Array | null>}
 */
export async function getAnimationPreview(name, opts) {
  const clean = String(name || "").trim();
  if (!clean) return null;
  const key = `${opts.pixel2mqttUrl}|${opts.displayId}|${clean}`;
  const hit = cache.get(key);
  const now = Date.now();
  if (hit) {
    const ttl = hit.data ? CACHE_TTL_MS : FAILURE_TTL_MS;
    if (now - hit.at < ttl) return hit.data;
  }

  const fetchImpl = opts.fetchImpl || fetch;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const base = opts.pixel2mqttUrl.replace(/\/$/, "");
  const filesBase = `${base}/api/displays/${encodeURIComponent(opts.displayId)}/files/anims`;

  /** @type {Uint8Array | null} */
  let data = null;
  try {
    const animFile = encodeURIComponent(`${clean}.anim`);
    const raw = await fetchBytes(
      `${filesBase}/${animFile}`,
      fetchImpl,
      timeoutMs,
    );
    const pxa = raw ? parsePxa(raw) : null;
    if (pxa) {
      /** @type {{ cx: number, cy: number } | null} */
      let clock = null;
      try {
        const clockFile = encodeURIComponent(`${clean}.clock`);
        const sidecar = await fetchBytes(
          `${filesBase}/${clockFile}`,
          fetchImpl,
          timeoutMs,
        );
        if (sidecar)
          clock = parseClockSidecar(new TextDecoder().decode(sidecar));
      } catch {
        // optional sidecar: no clock overlay when it can't be fetched
      }
      data = encodePreview(pxa, clock);
    }
  } catch {
    data = null;
  }
  cache.set(key, { at: now, data });
  return data;
}
