import { json } from "@sveltejs/kit";
import { getRuntime } from "$lib/server/runtime.js";
import { reorderScreens, listScreens } from "$lib/server/db.js";

/** @type {import('./$types').RequestHandler} */
export async function POST({ request }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid json" }, { status: 400 });
  }
  /** @type {number[] | null} */
  const ids = Array.isArray(body?.ids) ? body.ids.map(Number) : null;
  if (!ids || ids.some((n) => !Number.isInteger(n))) {
    return json(
      { error: "ids must be an array of screen ids" },
      { status: 400 },
    );
  }
  const runtime = getRuntime();
  const existing = listScreens(runtime.db).map((s) => s.id);
  if (
    ids.length !== existing.length ||
    ids.some((/** @type {number} */ id) => !existing.includes(id))
  ) {
    return json(
      { error: "ids must contain every screen exactly once" },
      { status: 400 },
    );
  }
  const screens = reorderScreens(runtime.db, [...new Set(ids)]);
  return json({ ok: true, screens });
}
