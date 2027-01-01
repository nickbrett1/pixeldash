// .anim (PXA1) decoding plus a compact PXD1 encoding used to ship real
// animation frames to the browser for the live preview. format matches
// pixeld-h6631's anim loader and pixel2mqtt's parsePXA:
//   "PXA1", uint16 frameCount, then per frame: uint16 delayMs + 52*32*3 RGB.
// PXD1 stores the first frame in full and later frames as pixel deltas against
// the previous frame (the Lighthouse scene changes ~11 of 1664 pixels/frame, so
// a 450-frame 2.2 MB .anim becomes ~30 KB on the wire).

const FRAME_W = 52;
const FRAME_H = 32;
const FRAME_BYTES = FRAME_W * FRAME_H * 3;
const PXD1_HEADER = 11;

/**
 * @param {Uint8Array} u8
 * @param {number} offset
 * @param {string} magic
 */
function hasMagic(u8, offset, magic) {
  if (u8.length < offset + magic.length) return false;
  for (let i = 0; i < magic.length; i++)
    if (u8[offset + i] !== magic.charCodeAt(i)) return false;
  return true;
}

/**
 * Parse a PXA1 .anim file. Returns null when the bytes are not a valid anim.
 * @param {Uint8Array | ArrayBuffer} buffer
 * @returns {{ width: number, height: number, frames: { delay: number, rgb: Uint8Array }[], total: number } | null}
 */
export function parsePxa(buffer) {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (!hasMagic(u8, 0, "PXA1")) return null;
  if (u8.length < 6) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const count = dv.getUint16(4, true);
  /** @type {{ delay: number, rgb: Uint8Array }[]} */
  const frames = [];
  let total = 0;
  let o = 6;
  for (let i = 0; i < count; i++) {
    if (o + 2 + FRAME_BYTES > u8.length) return null;
    // Same floor pixel2mqtt applies: the panel timer is ~30ms anyway.
    const delay = Math.max(20, dv.getUint16(o, true));
    frames.push({ delay, rgb: u8.subarray(o + 2, o + 2 + FRAME_BYTES) });
    total += delay;
    o += 2 + FRAME_BYTES;
  }
  return { width: FRAME_W, height: FRAME_H, frames, total };
}

/**
 * Parse a clock-scene sidecar ("<cx> <cy> <Label>", e.g. "15 6 Lighthouse").
 * @param {string} text
 * @returns {{ cx: number, cy: number, label: string } | null}
 */
export function parseClockSidecar(text) {
  if (typeof text !== "string") return null;
  const parts = text.trim().split(/\s+/);
  if (parts.length < 2) return null;
  const cx = Number.parseInt(parts[0], 10);
  const cy = Number.parseInt(parts[1], 10);
  if (!Number.isInteger(cx) || !Number.isInteger(cy)) return null;
  return { cx, cy, label: parts.slice(2).join(" ") };
}

/**
 * @typedef {{ width: number, height: number, frames: { delay: number, rgb: Uint8Array }[], total: number,
 *   clock: { cx: number, cy: number } | null }} DecodedAnim
 */

/**
 * Encode a parsed PXA1 animation as PXD1 for the browser preview.
 * @param {{ width: number, height: number, frames: { delay: number, rgb: Uint8Array }[] }} anim
 * @param {{ cx: number, cy: number } | null} [clock]
 * @returns {Uint8Array}
 */
export function encodePreview(anim, clock = null) {
  const width = anim.width;
  const height = anim.height;
  const frameBytes = width * height * 3;
  /** @type {Uint8Array[]} */
  const parts = [];
  const header = new Uint8Array(PXD1_HEADER);
  header.set([0x50, 0x58, 0x44, 0x31], 0); // "PXD1"
  header[4] = width;
  header[5] = height;
  new DataView(header.buffer).setUint16(6, anim.frames.length, true);
  header[8] = clock ? 1 : 0;
  header[9] = clock ? clampInt8(clock.cx) : 0;
  header[10] = clock ? clampInt8(clock.cy) : 0;
  parts.push(header);

  let prev = new Uint8Array(frameBytes);
  for (let f = 0; f < anim.frames.length; f++) {
    const { delay, rgb } = anim.frames[f];
    const head = new Uint8Array(2);
    new DataView(head.buffer).setUint16(0, delay, true);
    // The frame payload begins with a type byte: 0 = full RGB, 1 = delta list.
    const full = new Uint8Array(1 + frameBytes);
    full[0] = 0;
    full.set(rgb.subarray(0, frameBytes), 1);

    if (f === 0) {
      parts.push(head, full);
      prev = new Uint8Array(rgb.subarray(0, frameBytes));
      continue;
    }

    /** @type {number[]} */
    const changed = [];
    for (let p = 0; p < width * height; p++) {
      const k = p * 3;
      if (
        rgb[k] !== prev[k] ||
        rgb[k + 1] !== prev[k + 1] ||
        rgb[k + 2] !== prev[k + 2]
      )
        changed.push(p);
    }
    const delta = new Uint8Array(1 + 2 + changed.length * 5);
    delta[0] = 1;
    new DataView(delta.buffer).setUint16(1, changed.length, true);
    let d = 3;
    for (const p of changed) {
      const k = p * 3;
      new DataView(delta.buffer).setUint16(d, p, true);
      delta[d + 2] = rgb[k];
      delta[d + 3] = rgb[k + 1];
      delta[d + 4] = rgb[k + 2];
      d += 5;
    }
    parts.push(head, delta.length < full.length ? delta : full);
    prev = new Uint8Array(rgb.subarray(0, frameBytes));
  }

  let size = 0;
  for (const p of parts) size += p.length;
  const out = new Uint8Array(size);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/**
 * Decode a PXD1 preview payload (see encodePreview).
 * @param {Uint8Array | ArrayBuffer} buffer
 * @returns {DecodedAnim | null}
 */
export function decodePreview(buffer) {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (!hasMagic(u8, 0, "PXD1") || u8.length < PXD1_HEADER) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const width = u8[4];
  const height = u8[5];
  const count = dv.getUint16(6, true);
  const hasClock = Boolean(u8[8] & 1);
  const clock = hasClock
    ? { cx: toInt8(u8[9]), cy: toInt8(u8[10]) }
    : null;
  const frameBytes = width * height * 3;
  /** @type {{ delay: number, rgb: Uint8Array }[]} */
  const frames = [];
  let total = 0;
  let o = PXD1_HEADER;
  /** @type {Uint8Array} */
  let prev = new Uint8Array(frameBytes);
  for (let f = 0; f < count; f++) {
    if (o + 3 > u8.length) return null;
    const delay = Math.max(20, dv.getUint16(o, true));
    o += 2;
    const type = u8[o++];
    let rgb;
    if (type === 0) {
      if (o + frameBytes > u8.length) return null;
      rgb = new Uint8Array(frameBytes);
      rgb.set(u8.subarray(o, o + frameBytes));
      o += frameBytes;
    } else if (type === 1) {
      if (o + 2 > u8.length) return null;
      const changes = dv.getUint16(o, true);
      o += 2;
      if (o + changes * 5 > u8.length) return null;
      rgb = new Uint8Array(prev);
      for (let c = 0; c < changes; c++) {
        const p = dv.getUint16(o, true);
        const k = p * 3;
        if (k + 2 >= frameBytes) return null;
        rgb[k] = u8[o + 2];
        rgb[k + 1] = u8[o + 3];
        rgb[k + 2] = u8[o + 4];
        o += 5;
      }
    } else return null;
    frames.push({ delay, rgb });
    total += delay;
    prev = rgb;
  }
  return { width, height, frames, total, clock };
}

/**
 * The frame showing at `ms` into the loop (same rule as pixel2mqtt's frameAt).
 * @param {{ frames: { delay: number, rgb: Uint8Array }[], total: number }} anim
 * @param {number} ms
 * @returns {{ delay: number, rgb: Uint8Array }}
 */
export function frameAt(anim, ms) {
  if (anim.frames.length === 1 || !anim.total) return anim.frames[0];
  let t = ((ms % anim.total) + anim.total) % anim.total;
  for (const f of anim.frames) {
    if (t < f.delay) return f;
    t -= f.delay;
  }
  return anim.frames[0];
}

/** @param {number} n */
function clampInt8(n) {
  return Math.max(-128, Math.min(127, Math.round(n)));
}

/** @param {number} b */
function toInt8(b) {
  return b > 127 ? b - 256 : b;
}

/**
 * Parse a PXI1 icon file (pixel2mqtt / pixeld icon format):
 *   "PXI1", uint8 width, uint8 height, uint16 frameCount LE,
 *   then per frame: uint16 delayMs LE + width*height RGBA bytes.
 * Returns the shape screenrender.js expects for ctx.icons[name].
 * @param {Uint8Array | ArrayBuffer} buffer
 * @returns {{ w: number, h: number, frames: { delay: number, rgba: Uint8Array }[], total: number } | null}
 */
export function parsePxi(buffer) {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (!hasMagic(u8, 0, "PXI1") || u8.length < 8) return null;
  const w = u8[4];
  const h = u8[5];
  if (!w || !h) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const count = dv.getUint16(6, true);
  const frameBytes = w * h * 4;
  /** @type {{ delay: number, rgba: Uint8Array }[]} */
  const frames = [];
  let total = 0;
  let o = 8;
  for (let i = 0; i < count; i++) {
    if (o + 2 + frameBytes > u8.length) return null;
    const delay = Math.max(20, dv.getUint16(o, true));
    frames.push({ delay, rgba: u8.subarray(o + 2, o + 2 + frameBytes) });
    total += delay;
    o += 2 + frameBytes;
  }
  if (!frames.length) return null;
  return { w, h, frames, total };
}
