import { json } from "@sveltejs/kit";
import { getRuntime } from "$lib/server/runtime.js";

/** @type {import('./$types').RequestHandler} */
export async function POST({ request }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid json" }, { status: 400 });
  }
  const action = String(body?.action || "");
  const runtime = getRuntime();
  switch (action) {
    case "next":
      await runtime.engine.next();
      break;
    case "prev":
      await runtime.engine.prev();
      break;
    case "pause": {
      const secs = Number(body?.seconds);
      runtime.engine.pause(
        Number.isFinite(secs) && secs > 0 ? secs * 1000 : undefined,
      );
      break;
    }
    case "resume":
      runtime.engine.resume();
      break;
    default:
      return json({ error: `unknown action '${action}'` }, { status: 400 });
  }
  return json({ ok: true, status: runtime.engine.getStatus() });
}
