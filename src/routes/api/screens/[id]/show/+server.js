import { json } from "@sveltejs/kit";
import { getRuntime } from "$lib/server/runtime.js";
import { getScreen } from "$lib/server/db.js";

/** @type {import('./$types').RequestHandler} */
export async function POST({ params }) {
  const id = Number(params.id);
  const runtime = getRuntime();
  if (!Number.isInteger(id) || !getScreen(runtime.db, id)) {
    return json({ error: "not found" }, { status: 404 });
  }
  const screen = await runtime.engine.showById(id, { manual: true });
  if (!screen) return json({ error: "screen is disabled" }, { status: 409 });
  return json({ ok: true, status: runtime.engine.getStatus() });
}
