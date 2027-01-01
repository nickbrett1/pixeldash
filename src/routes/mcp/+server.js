// MCP endpoint (Streamable HTTP, stateless JSON-RPC) at /mcp.
import { getRuntime } from "$lib/server/runtime.js";
import { handleRpcBody } from "$lib/server/mcp.js";

/** @param {any} body @param {number} status */
function rpcResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}

/** @type {import('./$types').RequestHandler} */
export async function POST({ request }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return rpcResponse(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      },
      400,
    );
  }
  const runtime = getRuntime();
  const response = await handleRpcBody(runtime, body);
  if (response === null) {
    // JSON-RPC notification(s): accepted, no body.
    return new Response(null, { status: 202 });
  }
  return rpcResponse(response, 200);
}

/** @type {import('./$types').RequestHandler} */
export function GET() {
  return new Response(
    JSON.stringify({ error: "Use POST for MCP JSON-RPC requests" }),
    {
      status: 405,
      headers: { allow: "POST", "content-type": "application/json" },
    },
  );
}
