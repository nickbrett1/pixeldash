import { json } from "@sveltejs/kit";
import { getRuntime } from "$lib/server/runtime.js";
import { getAnimationPreview } from "$lib/server/anims.js";

/** Live PXD1 preview frames for a built-in .anim from pixel2mqtt. */
/** @type {import('./$types').RequestHandler} */
export async function GET({ params }) {
  const name = String(params.name || "").trim();
  if (!name) return json({ error: "missing name" }, { status: 400 });
  const cfg = getRuntime().config;
  const data = await getAnimationPreview(name, {
    pixel2mqttUrl: cfg.pixel2mqttUrl,
    displayId: cfg.displayId,
  });
  if (!data) return json({ error: "animation not available" }, { status: 404 });
  // encodePreview always returns a full-buffer Uint8Array over an ArrayBuffer.
  return new Response(/** @type {ArrayBuffer} */ (data.buffer), {
    headers: {
      "content-type": "application/octet-stream",
      "cache-control": "public, max-age=300",
    },
  });
}
