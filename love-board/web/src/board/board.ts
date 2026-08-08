import type { Op, ServerMsg, StrokeOp, Tool } from "./types";

// Must match the Worker's fixed logical canvas.
export const BOARD_W = 1080;
export const BOARD_H = 1350;

export interface BoardOptions {
  canvas: HTMLCanvasElement;
  apiBase: string; // e.g. "https://love-board.example.workers.dev"
  boardId: string;
  secret: string;
  author: string;
  onStatus?: (s: "connecting" | "open" | "closed") => void;
  onPeerCursor?: (x: number, y: number | null) => void;
}

const SNAPSHOT_DEBOUNCE_MS = 1500;

/**
 * Self-contained collaborative canvas: owns rendering, pointer input, the
 * WebSocket sync, and snapshot upload. The host (PWA) supplies a <canvas> and
 * drives tools via setTool/setColor/setSize/undo/clear. Text is handled inline.
 */
export class BoardClient {
  tool: Tool | "text" = "pen";
  color = "#111827";
  size = 6;

  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private opts: BoardOptions;

  private committed: Op[] = [];
  private live = new Map<string, StrokeOp>(); // in-progress strokes (mine + peer's)

  private ws: WebSocket | null = null;
  private destroyed = false;
  private reconnectDelay = 500;

  private drawingId: string | null = null;
  private pendingPoints: number[] = [];
  private flushQueued = false;
  private redrawQueued = false;
  private snapshotTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(opts: BoardOptions) {
    this.opts = opts;
    this.canvas = opts.canvas;
    this.canvas.width = BOARD_W;
    this.canvas.height = BOARD_H;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("2d context unavailable");
    this.ctx = ctx;

    this.canvas.style.touchAction = "none";
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerUp);

    this.render();
    this.connect();
  }

  // --- public controls ------------------------------------------------------

  setTool(t: Tool | "text") {
    this.tool = t;
  }
  setColor(c: string) {
    this.color = c;
  }
  setSize(n: number) {
    this.size = n;
  }
  undo() {
    this.send({ t: "undo" });
  }
  clear() {
    this.send({ t: "clear" });
  }

  destroy() {
    this.destroyed = true;
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.ws?.close();
  }

  // --- networking -----------------------------------------------------------

  private connect() {
    this.opts.onStatus?.("connecting");
    const url =
      this.opts.apiBase.replace(/^http/, "ws") +
      `/api/boards/${encodeURIComponent(this.opts.boardId)}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.addEventListener("open", () => {
      this.reconnectDelay = 500;
      // First frame authenticates (browsers can't set WS headers).
      ws.send(JSON.stringify({ t: "auth", secret: this.opts.secret, author: this.opts.author }));
      this.opts.onStatus?.("open");
    });
    ws.addEventListener("message", (evt) => {
      try {
        this.onServer(JSON.parse(evt.data as string) as ServerMsg);
      } catch {
        /* ignore malformed */
      }
    });
    ws.addEventListener("close", () => {
      this.opts.onStatus?.("closed");
      if (!this.destroyed) setTimeout(() => this.connect(), this.reconnectDelay);
      this.reconnectDelay = Math.min(this.reconnectDelay * 2, 8000);
    });
    ws.addEventListener("error", () => ws.close());
  }

  private send(msg: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private onServer(msg: ServerMsg) {
    switch (msg.t) {
      case "init":
        this.committed = msg.ops;
        this.live.clear();
        this.requestRender();
        break;
      case "op":
        this.live.delete(msg.op.id);
        this.committed.push(msg.op);
        this.requestRender();
        this.scheduleSnapshot();
        break;
      case "removed":
        this.committed = this.committed.filter((o) => o.id !== msg.id);
        this.requestRender();
        this.scheduleSnapshot();
        break;
      case "cleared":
        this.committed = [];
        this.live.clear();
        this.requestRender();
        this.scheduleSnapshot();
        break;
      case "stroke_start":
        this.live.set(msg.id, {
          id: msg.id,
          author: "peer",
          kind: "stroke",
          tool: msg.tool,
          color: msg.color,
          size: msg.size,
          points: [],
        });
        break;
      case "stroke_points": {
        const s = this.live.get(msg.id);
        if (s) {
          s.points.push(...msg.points);
          this.requestRender();
        }
        break;
      }
      case "cursor":
        this.opts.onPeerCursor?.(msg.x, msg.y);
        break;
    }
  }

  // --- pointer input --------------------------------------------------------

  private toBoard(e: PointerEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * BOARD_W;
    const y = ((e.clientY - r.top) / r.height) * BOARD_H;
    return [clamp(x, 0, BOARD_W), clamp(y, 0, BOARD_H)];
  }

  private onPointerDown = (e: PointerEvent) => {
    const [x, y] = this.toBoard(e);
    if (this.tool === "text") {
      this.openTextInput(e.clientX, e.clientY, x, y);
      return;
    }
    this.canvas.setPointerCapture(e.pointerId);
    const id = uid();
    this.drawingId = id;
    const stroke: StrokeOp = {
      id,
      author: this.opts.author,
      kind: "stroke",
      tool: this.tool,
      color: this.color,
      size: this.size,
      points: [x, y],
    };
    this.live.set(id, stroke);
    this.send({ t: "stroke_start", id, tool: this.tool, color: this.color, size: this.size });
    this.pendingPoints = [x, y];
    this.queueFlush();
    this.requestRender();
  };

  private onPointerMove = (e: PointerEvent) => {
    const [x, y] = this.toBoard(e);
    this.send({ t: "cursor", x, y });
    if (!this.drawingId) return;
    const stroke = this.live.get(this.drawingId);
    if (!stroke) return;
    stroke.points.push(x, y);
    this.pendingPoints.push(x, y);
    this.queueFlush();
    this.requestRender();
  };

  private onPointerUp = (e: PointerEvent) => {
    this.send({ t: "cursor", x: 0, y: null });
    if (!this.drawingId) return;
    const stroke = this.live.get(this.drawingId);
    this.flushPoints();
    this.drawingId = null;
    if (!stroke) return;
    this.live.delete(stroke.id);
    this.committed.push(stroke); // optimistic local commit
    this.send({ t: "stroke_end", op: stroke });
    this.requestRender();
    this.scheduleSnapshot();
    try {
      this.canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  // Batch streamed points to one message per frame.
  private queueFlush() {
    if (this.flushQueued) return;
    this.flushQueued = true;
    requestAnimationFrame(() => this.flushPoints());
  }
  private flushPoints() {
    this.flushQueued = false;
    if (!this.drawingId || this.pendingPoints.length === 0) return;
    this.send({ t: "stroke_points", id: this.drawingId, points: this.pendingPoints });
    this.pendingPoints = [];
  }

  // --- text -----------------------------------------------------------------

  private openTextInput(clientX: number, clientY: number, boardX: number, boardY: number) {
    const parent = this.canvas.parentElement ?? document.body;
    const input = document.createElement("input");
    input.type = "text";
    input.className = "board-text-input";
    Object.assign(input.style, {
      position: "fixed",
      left: `${clientX}px`,
      top: `${clientY}px`,
      font: `${this.displayScale() * this.size * 3}px sans-serif`,
      color: this.color,
      background: "transparent",
      border: "1px dashed rgba(0,0,0,.4)",
      outline: "none",
      zIndex: "1000",
    } as CSSStyleDeclaration);
    parent.appendChild(input);
    input.focus();

    let done = false; // guard: removing the input fires blur, which re-calls commit
    const commit = () => {
      if (done) return;
      done = true;
      const text = input.value.trim();
      input.remove();
      if (!text) return;
      const op: Op = {
        id: uid(),
        author: this.opts.author,
        kind: "text",
        x: boardX,
        y: boardY,
        text,
        color: this.color,
        size: this.size * 3, // text reads larger than a stroke of the same size
      };
      this.committed.push(op);
      this.send({ t: "text", op });
      this.requestRender();
      this.scheduleSnapshot();
    };
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") commit();
      if (ev.key === "Escape") {
        done = true;
        input.remove();
      }
    });
    input.addEventListener("blur", commit);
  }

  private displayScale(): number {
    return this.canvas.getBoundingClientRect().width / BOARD_W || 1;
  }

  // --- rendering ------------------------------------------------------------

  private requestRender() {
    if (this.redrawQueued) return;
    this.redrawQueued = true;
    requestAnimationFrame(() => {
      this.redrawQueued = false;
      this.render();
    });
  }

  private render() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, BOARD_W, BOARD_H); // transparent; page white comes from CSS
    for (const op of this.committed) this.drawOp(op);
    for (const s of this.live.values()) this.drawOp(s);
  }

  private drawOp(op: Op) {
    const ctx = this.ctx;
    if (op.kind === "text") {
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = op.color;
      ctx.textBaseline = "top";
      ctx.font = `${op.size}px sans-serif`;
      ctx.fillText(op.text, op.x, op.y);
      return;
    }
    const pts = op.points;
    if (pts.length < 2) return;
    ctx.globalCompositeOperation = op.tool === "eraser" ? "destination-out" : "source-over";
    ctx.strokeStyle = op.color;
    ctx.fillStyle = op.color;
    ctx.lineWidth = op.size;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (pts.length === 2) {
      ctx.beginPath();
      ctx.arc(pts[0], pts[1], op.size / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.stroke();
  }

  // --- snapshot upload ------------------------------------------------------

  private scheduleSnapshot() {
    if (this.snapshotTimer) clearTimeout(this.snapshotTimer);
    this.snapshotTimer = setTimeout(() => this.uploadSnapshot(), SNAPSHOT_DEBOUNCE_MS);
  }

  private async uploadSnapshot() {
    const png = await this.exportPng();
    if (!png) return;
    try {
      await fetch(
        `${this.opts.apiBase}/api/boards/${encodeURIComponent(this.opts.boardId)}/snapshot`,
        {
          method: "PUT",
          headers: { "Content-Type": "image/png", Authorization: `Bearer ${this.opts.secret}` },
          body: png,
        },
      );
    } catch {
      /* best-effort; retried on next change */
    }
  }

  // Flatten onto a white page for the widget snapshot.
  private exportPng(): Promise<Blob | null> {
    const out = document.createElement("canvas");
    out.width = BOARD_W;
    out.height = BOARD_H;
    const octx = out.getContext("2d")!;
    octx.fillStyle = "#ffffff";
    octx.fillRect(0, 0, BOARD_W, BOARD_H);
    octx.drawImage(this.canvas, 0, 0);
    return new Promise((resolve) => out.toBlob((b) => resolve(b), "image/png"));
  }
}

// --- helpers ----------------------------------------------------------------

function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}
function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}
