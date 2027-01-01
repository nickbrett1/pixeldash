import { json } from "@sveltejs/kit";
import { getRuntime } from "$lib/server/runtime.js";

// Manual step endpoint for the Stream Deck pedal (and anything else that can
// run a single HTTP request):
//   POST /api/step/next   -> next enabled screen in rotation order
//   POST /api/step/prev   -> previous enabled screen in rotation order
// Stepping pauses automatic rotation for the configured manual-pause duration
// (settings.manual_pause_seconds, default 30 s) and then resumes.
/** @type {import('./$types').RequestHandler} */
export async function POST({ params }) {
  const direction = String(params.direction || "").toLowerCase();
  if (direction !== "next" && direction !== "prev") {
    return json(
      { error: `unknown direction '${direction}' (use next or prev)` },
      { status: 400 },
    );
  }
  const runtime = getRuntime();
  const screen =
    direction === "prev"
      ? await runtime.engine.prev()
      : await runtime.engine.next();
  if (!screen) {
    return json({ error: "no enabled screens" }, { status: 409 });
  }
  const status = runtime.engine.getStatus();
  return json({ ok: true, direction, showing: status.showing, status });
}

/** Reject GET explicitly so a stray fetch can't silently step the panel. */
/** @type {import('./$types').RequestHandler} */
export function GET() {
  return json(
    { error: "use POST /api/step/next or POST /api/step/prev" },
    { status: 405, headers: { allow: "POST" } },
  );
}
