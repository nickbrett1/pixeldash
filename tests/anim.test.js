// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  parsePxa,
  encodePreview,
  decodePreview,
  parseClockSidecar,
  frameAt,
} from "../src/lib/render/anim.js";
import {
  getAnimationPreview,
  clearAnimationCache,
} from "../src/lib/server/anims.js";

const W = 52;
const H = 32;
const FRAME = W * H * 3;

/** @param {(p: number) => number[]} col */
function fillFrame(col) {
  const rgb = new Uint8Array(FRAME);
  for (let p = 0; p < W * H; p++) rgb.set(col(p), p * 3);
  return rgb;
}

/** @param {{ delay?: number, rgb: Uint8Array }[]} frames */
function buildPxa(frames) {
  const out = new Uint8Array(6 + frames.length * (2 + FRAME));
  const dv = new DataView(out.buffer);
  out.set([0x50, 0x58, 0x41, 0x31], 0); // PXA1
  dv.setUint16(4, frames.length, true);
  let o = 6;
  for (const f of frames) {
    dv.setUint16(o, f.delay ?? 34, true);
    out.set(f.rgb, o + 2);
    o += 2 + FRAME;
  }
  return out;
}

describe("anim PXA1 / PXD1", () => {
  it("parses PXA1 and reproduces every pixel through encode/decode", () => {
    const f0 = fillFrame((p) => [p % 255, 100, 50]);
    const f1 = new Uint8Array(f0);
    f1.set([1, 2, 3], 0);
    f1.set([9, 8, 7], (W * 5 + 7) * 3);
    // a frame where everything changes exercises the "full frame" path
    const f2 = fillFrame((p) => [255 - (p % 255), 10, 20]);

    const pxa = parsePxa(
      buildPxa([{ rgb: f0 }, { rgb: f1, delay: 50 }, { rgb: f2 }]),
    );
    expect(pxa).not.toBeNull();
    expect(pxa.frames).toHaveLength(3);
    expect(pxa.total).toBe(34 + 50 + 34);

    const bytes = encodePreview(pxa, { cx: 15, cy: 6 });
    const decoded = decodePreview(bytes);
    expect(decoded).not.toBeNull();
    expect(decoded.width).toBe(W);
    expect(decoded.height).toBe(H);
    expect(decoded.clock).toEqual({ cx: 15, cy: 6 });
    expect(decoded.frames.map((f) => f.delay)).toEqual([34, 50, 34]);
    for (let i = 0; i < 3; i++) {
      expect(Buffer.from(decoded.frames[i].rgb)).toEqual(
        Buffer.from(pxa.frames[i].rgb),
      );
    }
  });

  it("keeps the compact preview small for sparse frame changes", () => {
    const frames = [];
    const base = fillFrame(() => [78, 199, 254]);
    for (let i = 0; i < 100; i++) {
      const rgb = new Uint8Array(base);
      rgb.set([i & 255, 0, 0], (i * 3) % FRAME);
      frames.push({ rgb });
    }
    const pxa = parsePxa(buildPxa(frames));
    const bytes = encodePreview(pxa);
    expect(bytes.length).toBeLessThan(10000);
    const decoded = decodePreview(bytes);
    expect(decoded.frames).toHaveLength(100);
    expect(decoded.clock).toBeNull();
    expect(Buffer.from(decoded.frames[99].rgb)).toEqual(
      Buffer.from(frames[99].rgb),
    );
  });

  it("rejects malformed payloads", () => {
    expect(parsePxa(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(parsePxa(new TextEncoder().encode("PXA1\u0002"))).toBeNull();
    expect(decodePreview(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it("parses clock sidecars and picks the right frame", () => {
    expect(parseClockSidecar("15 6 Lighthouse\n")).toEqual({
      cx: 15,
      cy: 6,
      label: "Lighthouse",
    });
    expect(parseClockSidecar("nope")).toBeNull();
    const anim = {
      total: 100,
      frames: [
        { delay: 40, rgb: new Uint8Array([1]) },
        { delay: 60, rgb: new Uint8Array([2]) },
      ],
    };
    expect(frameAt(anim, 0).rgb[0]).toBe(1);
    expect(frameAt(anim, 39).rgb[0]).toBe(1);
    expect(frameAt(anim, 40).rgb[0]).toBe(2);
    expect(frameAt(anim, 100).rgb[0]).toBe(1);
    expect(frameAt(anim, 140).rgb[0]).toBe(2);
    expect(frameAt(anim, -10).rgb[0]).toBe(2);
  });

  it("fetches the anim + clock sidecar from pixel2mqtt and caches it", async () => {
    clearAnimationCache();
    const frame = fillFrame(() => [4, 5, 6]);
    const raw = buildPxa([{ rgb: frame }]);
    /** @type {string[]} */
    const calls = [];
    /** @type {typeof fetch} */
    const fakeFetch = async (url) => {
      const u = String(url);
      calls.push(u);
      if (u.endsWith("Lighthouse.anim"))
        return new Response(raw, { status: 200 });
      if (u.endsWith("Lighthouse.clock"))
        return new Response("15 6 Lighthouse", { status: 200 });
      return new Response("not found", { status: 404 });
    };
    const opts = {
      pixel2mqttUrl: "http://p2m:8466",
      displayId: "disp1",
      fetchImpl: fakeFetch,
    };
    const first = await getAnimationPreview("Lighthouse", opts);
    expect(first).not.toBeNull();
    const decoded = decodePreview(first);
    expect(decoded.clock).toEqual({ cx: 15, cy: 6 });
    expect(decoded.frames).toHaveLength(1);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain(
      "/api/displays/disp1/files/anims/Lighthouse.anim",
    );

    const second = await getAnimationPreview("Lighthouse", opts);
    expect(second).toBe(first);
    expect(calls).toHaveLength(2);

    const missing = await getAnimationPreview("Nope", opts);
    expect(missing).toBeNull();
  });
});
