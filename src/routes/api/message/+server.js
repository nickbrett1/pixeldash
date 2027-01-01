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
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message) return json({ error: "message is required" }, { status: 400 });
  const runtime = getRuntime();
  const result = await runtime.pushMessage({
    message: message.slice(0, 200),
    duration: typeof body.duration === "number" ? body.duration : undefined,
    color: typeof body.color === "string" ? body.color : undefined,
    sound: typeof body.sound === "boolean" ? body.sound : undefined,
    animation: typeof body.animation === "string" ? body.animation : undefined,
  });
  return json(result);
}
