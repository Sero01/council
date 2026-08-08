import { DurableObject } from "cloudflare:workers";
import { parseServiceAccount, sendPush } from "./fcm";
import type { Env } from "./index";

// Fixed logical canvas — portrait, phone-first. Change here to reshape the board.
const BOARD_W = 1080;
const BOARD_H = 1350;

const MAX_SNAPSHOT_BYTES = 2_000_000;

// Don't ping the phones more than once per this window (a drawing flurry = one ping).
const PUSH_COOLDOWN_MS = 15_000;

type StrokeOp = {
  id: string;
  author: string;
  kind: "stroke";
  tool: "pen" | "eraser";
  color: string;
  size: number;
  points: number[]; // flat [x0,y0,x1,y1,...] in board coords
};

type TextOp = {
  id: string;
  author: string;
  kind: "text";
  x: number;
  y: number;
  text: string;
  color: string;
  size: number;
};

type Op = StrokeOp | TextOp;

export class Board extends DurableObject<Env> {
  private sessions = new Map<WebSocket, { author: string; authed: boolean }>();
  private secret: string | null = null;
  // Author of the most recent committed change — the one person NOT to notify.
  private lastDrawAuthor = "";
  private lastPushAt = 0;
  private boardIdStr = "";
  // Only real draws notify; a reconnect/init snapshot upload must not ping anyone.
  private pendingNotify = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS ops(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT, data TEXT);
         CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
         CREATE TABLE IF NOT EXISTS snap(id INTEGER PRIMARY KEY, png BLOB, etag TEXT);
         CREATE TABLE IF NOT EXISTS tokens(token TEXT PRIMARY KEY, author TEXT, ts INTEGER);`,
      );
      const rows = this.ctx.storage.sql.exec("SELECT v FROM meta WHERE k='secret'").toArray();
      this.secret = rows.length ? (rows[0].v as string) : null;
    });
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const parts = url.pathname.split("/").filter(Boolean);
    this.boardIdStr = parts[2] ?? this.boardIdStr; // remember which board we are, for push payloads
    const action = parts[3];
    if (action === "ws") return this.handleWs(req);
    if (action === "snapshot") return this.handleSnapshot(req);
    if (action === "register") return this.handleRegister(req);
    return new Response("not found", { status: 404 });
  }

  // --- auth -----------------------------------------------------------------

  // Trust-on-first-use: the first client to present a secret claims the board.
  // Safe here because both boardId and secret come from an unguessable invite link.
  private checkSecret(secret: string | undefined | null): boolean {
    if (!secret) return false;
    if (this.secret === null) {
      this.secret = secret;
      this.ctx.storage.sql.exec("INSERT OR REPLACE INTO meta(k,v) VALUES('secret',?)", secret);
      return true;
    }
    return safeEqual(this.secret, secret);
  }

  private bearer(req: Request): boolean {
    const m = /^Bearer\s+(.+)$/.exec(req.headers.get("Authorization") ?? "");
    return m ? this.checkSecret(m[1]) : false;
  }

  // --- websocket ------------------------------------------------------------

  private handleWs(req: Request): Response {
    if (req.headers.get("Upgrade") !== "websocket") {
      return new Response("expected websocket", { status: 426 });
    }
    const { 0: client, 1: server } = new WebSocketPair();
    server.accept();
    this.sessions.set(server, { author: "anon", authed: false });

    server.addEventListener("message", (evt) => {
      let msg: any;
      try {
        msg = JSON.parse(typeof evt.data === "string" ? evt.data : "");
      } catch {
        return;
      }
      const sess = this.sessions.get(server);
      if (!sess) return;

      // Browsers can't set headers on WS, so the first frame must authenticate.
      if (!sess.authed) {
        if (msg.t === "auth" && this.checkSecret(msg.secret)) {
          sess.authed = true;
          sess.author = typeof msg.author === "string" ? msg.author.slice(0, 40) : "anon";
          server.send(JSON.stringify({ t: "init", w: BOARD_W, h: BOARD_H, ops: this.loadOps() }));
          this.broadcastPresence();
        } else {
          server.close(4001, "unauthorized");
        }
        return;
      }
      this.onMessage(server, sess.author, msg);
    });

    const drop = () => {
      this.sessions.delete(server);
      this.broadcastPresence();
    };
    server.addEventListener("close", drop);
    server.addEventListener("error", drop);

    return new Response(null, { status: 101, webSocket: client });
  }

  private onMessage(sender: WebSocket, author: string, msg: any) {
    switch (msg.t) {
      // Live-feel frames: relayed to the peer, not persisted.
      case "stroke_start":
      case "stroke_points":
      case "cursor":
        this.broadcast(msg, sender);
        break;

      // Canonical, persisted operations.
      case "stroke_end":
      case "text": {
        const op = normalizeOp(msg.op, author);
        if (op) {
          this.appendOp(op);
          this.markDraw(author);
          this.broadcast({ t: "op", op }, sender);
        }
        break;
      }

      case "undo": {
        const id = this.undoLast(author);
        if (id) {
          this.markDraw(author);
          this.broadcast({ t: "removed", id }); // to all, so both re-render identically
        }
        break;
      }

      case "clear":
        this.ctx.storage.sql.exec("DELETE FROM ops");
        this.markDraw(author);
        this.broadcast({ t: "cleared" });
        break;
    }
  }

  // Tell everyone how many people are currently on the board (for the cat parade).
  private broadcastPresence() {
    let count = 0;
    for (const s of this.sessions.values()) if (s.authed) count++;
    this.broadcast({ t: "presence", count });
  }

  private broadcast(msg: unknown, except?: WebSocket) {
    const s = JSON.stringify(msg);
    for (const ws of this.sessions.keys()) {
      if (ws === except) continue;
      try {
        ws.send(s);
      } catch {
        this.sessions.delete(ws);
      }
    }
  }

  // --- op log ---------------------------------------------------------------

  private loadOps(): Op[] {
    return this.ctx.storage.sql
      .exec("SELECT data FROM ops ORDER BY seq")
      .toArray()
      .map((r) => JSON.parse(r.data as string) as Op);
  }

  private appendOp(op: Op) {
    this.ctx.storage.sql.exec("INSERT INTO ops(id,data) VALUES(?,?)", op.id, JSON.stringify(op));
  }

  private undoLast(author: string): string | null {
    const rows = this.ctx.storage.sql
      .exec(
        "SELECT seq,id FROM ops WHERE json_extract(data,'$.author')=? ORDER BY seq DESC LIMIT 1",
        author,
      )
      .toArray();
    if (!rows.length) return null;
    this.ctx.storage.sql.exec("DELETE FROM ops WHERE seq=?", rows[0].seq);
    return rows[0].id as string;
  }

  // --- snapshot -------------------------------------------------------------

  private async handleSnapshot(req: Request): Promise<Response> {
    if (!this.bearer(req)) return new Response("unauthorized", { status: 401 });

    if (req.method === "PUT") {
      const buf = await req.arrayBuffer();
      if (buf.byteLength === 0) return new Response("empty body", { status: 400 });
      if (buf.byteLength > MAX_SNAPSHOT_BYTES) return new Response("too large", { status: 413 });
      const etag = `"${Date.now().toString(36)}"`;
      this.ctx.storage.sql.exec("INSERT OR REPLACE INTO snap(id,png,etag) VALUES(1,?,?)", buf, etag);
      // Snapshot is now fresh — notify the other person's phone(s).
      this.ctx.waitUntil(this.notifyPeers());
      return new Response(null, { status: 204, headers: { ETag: etag } });
    }

    if (req.method === "GET") {
      const rows = this.ctx.storage.sql.exec("SELECT png,etag FROM snap WHERE id=1").toArray();
      if (!rows.length) return new Response("no snapshot", { status: 404 });
      const etag = rows[0].etag as string;
      const headers = { ETag: etag, "Cache-Control": "private, no-cache" };
      if (req.headers.get("If-None-Match") === etag) {
        return new Response(null, { status: 304, headers });
      }
      return new Response(rows[0].png as ArrayBuffer, {
        headers: { ...headers, "Content-Type": "image/png" },
      });
    }

    return new Response("method not allowed", { status: 405 });
  }

  // --- push notifications ---------------------------------------------------

  // A phone registers its FCM token (with the same display name it uses on the board).
  private async handleRegister(req: Request): Promise<Response> {
    if (!this.bearer(req)) return new Response("unauthorized", { status: 401 });
    if (req.method !== "POST") return new Response("method not allowed", { status: 405 });

    let body: any;
    try {
      body = await req.json();
    } catch {
      return new Response("bad json", { status: 400 });
    }
    const token = typeof body?.token === "string" ? body.token.trim() : "";
    if (!token || token.length > 4096) return new Response("bad token", { status: 400 });
    const author = typeof body?.author === "string" ? body.author.slice(0, 40) : "";

    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO tokens(token,author,ts) VALUES(?,?,?)",
      token,
      author,
      Date.now(),
    );
    return new Response(null, { status: 204 });
  }

  // Remember who just changed the board, so the next snapshot upload notifies the peer.
  private markDraw(author: string) {
    this.lastDrawAuthor = author;
    this.pendingNotify = true;
  }

  // Push a "new doodle" ping to every registered device EXCEPT the drawer's own.
  private async notifyPeers(): Promise<void> {
    if (!this.pendingNotify) return; // snapshot upload with no fresh draw (e.g. reconnect)
    const sa = parseServiceAccount(this.env.FCM_SERVICE_ACCOUNT);
    if (!sa) return; // FCM not configured — feature simply stays off.

    const now = Date.now();
    if (now - this.lastPushAt < PUSH_COOLDOWN_MS) return; // keep pending for the next upload
    this.pendingNotify = false;
    this.lastPushAt = now;

    const author = this.lastDrawAuthor;
    const rows = this.ctx.storage.sql
      .exec("SELECT token FROM tokens WHERE author <> ?", author)
      .toArray();
    if (!rows.length) return;

    const data = { type: "doodle", boardId: this.boardIdStr, author };
    const collapseKey = this.boardIdStr || "love-board";
    for (const r of rows) {
      const token = r.token as string;
      const result = await sendPush(sa, token, data, collapseKey);
      if (result === "gone") {
        this.ctx.storage.sql.exec("DELETE FROM tokens WHERE token=?", token);
      }
    }
  }
}

// --- helpers ----------------------------------------------------------------

function normalizeOp(raw: any, author: string): Op | null {
  if (!raw || typeof raw.id !== "string") return null;
  if (raw.kind === "stroke") {
    if ((raw.tool !== "pen" && raw.tool !== "eraser") || !Array.isArray(raw.points)) return null;
    return {
      id: raw.id,
      author,
      kind: "stroke",
      tool: raw.tool,
      color: String(raw.color ?? "#000000"),
      size: clampNum(raw.size, 1, 200, 4),
      points: raw.points.map(Number).filter((n: number) => Number.isFinite(n)),
    };
  }
  if (raw.kind === "text") {
    if (typeof raw.text !== "string") return null;
    return {
      id: raw.id,
      author,
      kind: "text",
      x: clampNum(raw.x, 0, BOARD_W, 0),
      y: clampNum(raw.y, 0, BOARD_H, 0),
      text: raw.text.slice(0, 500),
      color: String(raw.color ?? "#000000"),
      size: clampNum(raw.size, 8, 200, 32),
    };
  }
  return null;
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

// Constant-time compare so the secret can't be recovered by timing.
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
