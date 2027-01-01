import { json } from "@sveltejs/kit";
import { getRuntime } from "$lib/server/runtime.js";
import { getIconPreview } from "$lib/server/icons.js";

/** Raw PXI1 icon bytes so the browser preview can draw icon screens. */
/** @type {import('./$types').RequestHandler} */
export async function GET({ params }) {
  const name = String(params.name || "").trim();
  if (!name) return json({ error: "missing name" }, { status: 400 });
  const cfg = getRuntime().config;
  const data = await getIconPreview(name, {
    pixel2mqttUrl: cfg.pixel2mqttUrl,
    displayId: cfg.displayId,
  });
  if (!data) return json({ error: "icon not available" }, { status: 404 });
  return new Response(
    /** @type {ArrayBuffer} */ (
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
    ),
    {
      headers: {
        "content-type": "application/octet-stream",
        "cache-control": "public, max-age=300",
      },
    },
  );
}
