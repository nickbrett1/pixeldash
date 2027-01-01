// Fetches a .pxi icon from pixel2mqtt so the web preview can draw screens that
// reference display icons (e.g. character sprite screens) exactly as the panel does.
import { parsePxi } from "$lib/render/anim.js";

const CACHE_TTL_MS = 10 * 60 * 1000;
const FAILURE_TTL_MS = 15 * 1000;
/** @type {Map<string, { at: number, data: Uint8Array | null }>} */
const cache = new Map();

export function clearIconCache() {
  cache.clear();
}

/**
 * @typedef {{ pixel2mqttUrl: string, displayId: string, fetchImpl?: typeof fetch, timeoutMs?: number }} IconFetchOpts
 */

/**
 * Fetch the raw PXI1 bytes for an icon, cached in memory. Validates that the
 * bytes parse before caching them as a success.
 * @param {string} name icon name without ".pxi" (e.g. "ChBitmapKid")
 * @param {IconFetchOpts} opts
 * @returns {Promise<Uint8Array | null>}
 */
export async function getIconPreview(name, opts) {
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
  const base = opts.pixel2mqttUrl.replace(/\/$/, "");
  const file = `${clean}.pxi`;
  const url = `${base}/api/displays/${encodeURIComponent(opts.displayId)}/files/icons/${encodeURIComponent(file)}`;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error("icon fetch timeout")),
    opts.timeoutMs ?? 8000,
  );
  /** @type {Uint8Array | null} */
  let data = null;
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (res.ok) {
      const raw = new Uint8Array(await res.arrayBuffer());
      if (parsePxi(raw)) data = raw;
    }
  } catch {
    data = null;
  } finally {
    clearTimeout(timer);
  }
  cache.set(key, { at: now, data });
  return data;
}
