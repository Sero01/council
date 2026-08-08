export { Board } from "./board";

export interface Env {
  BOARD: DurableObjectNamespace;
  // Firebase service-account JSON for FCM push (set via `wrangler secret put`).
  // Optional — push notifications stay off until configured.
  FCM_SERVICE_ACCOUNT?: string;
}

// boardId comes from the invite link; keep it URL/path safe.
const BOARD_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const parts = url.pathname.split("/").filter(Boolean);

    // /api/boards/:boardId/(ws|snapshot)
    if (parts[0] === "api" && parts[1] === "boards" && parts[2]) {
      const boardId = parts[2];
      if (!BOARD_ID_RE.test(boardId)) {
        return cors(new Response("bad board id", { status: 400 }));
      }
      const action = parts[3];
      const stub = env.BOARD.get(env.BOARD.idFromName(boardId));

      if (action === "ws") {
        // WebSocket upgrade is same-origin/no-CORS; forward untouched.
        return stub.fetch(req);
      }
      if (action === "snapshot" || action === "devices") {
        if (req.method === "OPTIONS") return cors(new Response(null, { status: 204 }));
        return cors(await stub.fetch(req));
      }
    }

    return new Response("not found", { status: 404 });
  },
};

// Bearer auth means no cookies, so a wildcard origin is safe here.
function cors(res: Response): Response {
  const h = new Headers(res.headers);
  h.set("Access-Control-Allow-Origin", "*");
  h.set("Access-Control-Allow-Methods", "GET,PUT,DELETE,OPTIONS");
  h.set("Access-Control-Allow-Headers", "Authorization,Content-Type,If-None-Match");
  h.set("Access-Control-Expose-Headers", "ETag");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}
