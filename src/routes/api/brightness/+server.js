import { json } from "@sveltejs/kit";
import { getRuntime } from "$lib/server/runtime.js";

const SCHEDULE_FIELDS = [
  "autoDim",
  "dayBrightness",
  "nightBrightness",
  "dayStart",
  "nightStart",
];

/** @type {import('./$types').RequestHandler} */
export function GET() {
  return json(getRuntime().brightnessState(), {
    headers: { "cache-control": "no-store" },
  });
}

/** @param {any} body */
function hasScheduleFields(body) {
  return SCHEDULE_FIELDS.some((key) => body?.[key] !== undefined);
}

/** @param {Request} request */
async function parse(request) {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

/** @type {import('./$types').RequestHandler} */
async function update({ request }) {
  const body = await parse(request);
  if (body === undefined || body === null || typeof body !== "object") {
    return json({ error: "invalid json" }, { status: 400 });
  }
  const runtime = getRuntime();
  const schedule = hasScheduleFields(body);
  // `manual: false` on its own clears any manual override and lets the
  // schedule resume, without needing a brightness value.
  const clearOverride = body.manual === false && body.brightness === undefined;
  if (!schedule && body.brightness === undefined && !clearOverride) {
    return json(
      { error: "brightness, manual:false or a schedule field is required" },
      { status: 400 },
    );
  }
  try {
    if (schedule) {
      /** @type {Record<string, unknown>} */
      const patch = {};
      for (const key of SCHEDULE_FIELDS) {
        if (body[key] !== undefined) patch[key] = body[key];
      }
      runtime.setBrightnessConfig(patch);
    }
    if (body.brightness !== undefined) {
      runtime.setBrightness(body.brightness, {
        manual: body.manual !== false,
      });
    } else if (clearOverride) {
      runtime.clearBrightnessOverride();
    }
    return json({ ok: true, ...runtime.brightnessState() });
  } catch (err) {
    return json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
}

export const PATCH = update;
export const POST = update;
