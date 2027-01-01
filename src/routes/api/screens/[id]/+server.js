import { json } from "@sveltejs/kit";
import { getRuntime } from "$lib/server/runtime.js";
import { updateScreen, getScreen } from "$lib/server/db.js";

/** @type {import('./$types').RequestHandler} */
export async function PATCH({ params, request }) {
  const id = Number(params.id);
  if (!Number.isInteger(id)) return json({ error: "bad id" }, { status: 400 });
  const runtime = getRuntime();
  if (!getScreen(runtime.db, id))
    return json({ error: "not found" }, { status: 404 });
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid json" }, { status: 400 });
  }
  /** @type {any} */
  const patch = {};
  if (body.enabled !== undefined) patch.enabled = Boolean(body.enabled);
  if (body.dwell_seconds !== undefined) {
    const dwell = Number(body.dwell_seconds);
    if (!Number.isFinite(dwell) || dwell < 2 || dwell > 3600) {
      return json({ error: "dwell_seconds must be 2..3600" }, { status: 400 });
    }
    patch.dwell_seconds = Math.round(dwell);
  }
  if (typeof body.title === "string" && body.title.trim())
    patch.title = body.title.trim().slice(0, 60);
  if (typeof body.scr === "string") patch.scr = body.scr;
  const updated = updateScreen(runtime.db, id, patch);
  return json({ screen: { ...updated, preview: undefined } });
}
