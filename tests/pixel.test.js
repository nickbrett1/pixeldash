// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  screenFileName,
  uploadScreen,
  pixelTopics,
  notifyPayload,
} from "../src/lib/server/pixel.js";

describe("pixel protocol helpers", () => {
  it("sanitises screen names into safe file names", () => {
    expect(screenFileName("DeepSeek spend")).toBe("DeepSeek_spend");
    expect(screenFileName("../../etc/passwd")).toBe("etc_passwd");
    expect(screenFileName("!!!")).toBe("Screen");
    expect(screenFileName("_trim_")).toBe("trim");
    expect(screenFileName("x".repeat(80))).toHaveLength(40);
  });

  it("builds the pixel2mqtt topic map", () => {
    expect(pixelTopics("pixel2mqtt/pixel/")).toEqual({
      values: "pixel2mqtt/pixel/values/set",
      screen: "pixel2mqtt/pixel/screen/set",
      animation: "pixel2mqtt/pixel/animation/set",
      clockStyle: "pixel2mqtt/pixel/clock_style/set",
      mode: "pixel2mqtt/pixel/mode/set",
      text: "pixel2mqtt/pixel/text/set",
      notify: "pixel2mqtt/pixel/notify/set",
      brightness: "pixel2mqtt/pixel/brightness/set",
    });
  });

  it("builds notify payloads, trimming the message and keeping only set fields", () => {
    expect(JSON.parse(notifyPayload({ message: "hi" }))).toEqual({
      message: "hi",
    });
    expect(
      JSON.parse(
        notifyPayload({
          message: "x".repeat(300),
          duration: 5,
          color: "#ff0000",
          sound: true,
          animation: "Lighthouse",
        }),
      ),
    ).toEqual({
      message: "x".repeat(200),
      duration: 5,
      color: "#ff0000",
      sound: true,
      animation: "Lighthouse",
    });
  });

  it("uploads a screen with PUT and returns file name + content hash", async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200, text: async () => "" };
    };
    const res = await uploadScreen(
      { name: "Lighthouse clock!", scr: "PXS1\nfoo" },
      {
        pixel2mqttUrl: "http://ryzen:8466/",
        displayId: "cc b",
        fetchImpl,
      },
    );
    expect(res.name).toBe("Lighthouse_clock");
    expect(res.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      "http://ryzen:8466/api/displays/cc%20b/screens/Lighthouse_clock",
    );
    expect(calls[0].init.method).toBe("PUT");
    expect(JSON.parse(calls[0].init.body)).toEqual({
      scr: "PXS1\nfoo",
      bindings: [],
      group: null,
      controls: [],
    });
  });

  it("throws with the HTTP status and body snippet when the upload fails", async () => {
    const fetchImpl = async () => ({
      ok: false,
      status: 400,
      text: async () => "bad screen ".repeat(30),
    });
    await expect(
      uploadScreen(
        { name: "Bad", scr: "PXS1" },
        { pixel2mqttUrl: "http://ryzen:8466", displayId: "d", fetchImpl },
      ),
    ).rejects.toThrow(/screen upload failed: HTTP 400/);
  });

  it("tolerates an unreadable error body", async () => {
    const fetchImpl = async () => ({
      ok: false,
      status: 500,
      text: async () => {
        throw new Error("stream closed");
      },
    });
    await expect(
      uploadScreen(
        { name: "Bad", scr: "PXS1" },
        { pixel2mqttUrl: "http://ryzen:8466", displayId: "d", fetchImpl },
      ),
    ).rejects.toThrow(/HTTP 500/);
  });

  it("aborts the upload after the timeout", async () => {
    const fetchImpl = async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () =>
          reject(init.signal.reason || new Error("aborted")),
        );
      });
    await expect(
      uploadScreen(
        { name: "Slow", scr: "PXS1" },
        {
          pixel2mqttUrl: "http://ryzen:8466",
          displayId: "d",
          fetchImpl,
          timeoutMs: 15,
        },
      ),
    ).rejects.toThrow(/upload timeout|aborted/);
  });
});
