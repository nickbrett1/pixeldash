import { json } from "@sveltejs/kit";
import { getRuntime } from "$lib/server/runtime.js";
import {
  getManualPauseSeconds,
  setManualPauseSeconds,
} from "$lib/server/db.js";

/** @type {import('./$types').RequestHandler} */
export function GET() {
  const runtime = getRuntime();
  return json(
    { manualPauseSeconds: getManualPauseSeconds(runtime.db) },
    { headers: { "cache-control": "no-store" } },
  );
}

/** @param {any} runtime @param {any} body */
function apply(runtime, body) {
  if (body?.manualPauseSeconds === undefined) {
    return json({ error: "manualPauseSeconds is required" }, { status: 400 });
  }
  try {
    const manualPauseSeconds = setManualPauseSeconds(
      runtime.db,
      body.manualPauseSeconds,
    );
    return json({ ok: true, manualPauseSeconds });
  } catch (err) {
    return json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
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
  if (body === undefined)
    return json({ error: "invalid json" }, { status: 400 });
  return apply(getRuntime(), body);
}

export const POST = update;
export const PATCH = update;
