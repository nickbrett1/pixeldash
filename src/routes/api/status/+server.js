import { json } from "@sveltejs/kit";
import { getRuntime } from "$lib/server/runtime.js";

/** @type {import('./$types').RequestHandler} */
export function GET() {
  return json(getRuntime().snapshot(), {
    headers: { "cache-control": "no-store" },
  });
}
