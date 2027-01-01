import { getRuntime } from "$lib/server/runtime.js";

/** @type {import('./$types').PageServerLoad} */
export function load() {
  return getRuntime().snapshot();
}
