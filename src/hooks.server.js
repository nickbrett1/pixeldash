// Start the pixeldash runtime (data refresh, rotation loop, MQTT) once when
// the SvelteKit server boots. initRuntime() is itself guarded on globalThis so
// dev HMR does not double-start the loops.
import { initRuntime } from "$lib/server/runtime.js";

try {
  initRuntime();
} catch (err) {
  console.error("[pixeldash] runtime start failed", err);
}
