// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardClient } from "./board";

// The engine touches canvas/WebSocket/fetch; stub just enough to drive the
// exit-flush behavior without a real rendering context or network.
let visState: DocumentVisibilityState = "visible";
function setVisibility(v: DocumentVisibilityState) {
  visState = v;
  document.dispatchEvent(new Event("visibilitychange"));
}
function exitUploads(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.filter(([url]) => String(url).includes("reason=exit"));
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("BoardClient exit flush", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    document.body.innerHTML = "";
    visState = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visState });
    (HTMLCanvasElement.prototype as any).getContext = vi.fn(
      () => new Proxy({}, { get: () => () => {} }) as any,
    );
    (HTMLCanvasElement.prototype as any).toBlob = function (cb: (b: Blob) => void) {
      cb(new Blob(["x"], { type: "image/png" }));
    };
    fetchMock = vi.fn(async () => ({ ok: true }) as any);
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal(
      "WebSocket",
      class {
        static OPEN = 1;
        readyState = 1;
        addEventListener() {}
        send() {}
        close() {}
      } as any,
    );
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  function makeBoard() {
    const canvas = document.createElement("canvas");
    document.body.appendChild(canvas);
    return new BoardClient({
      canvas,
      apiBase: "https://api.test",
      boardId: "b1",
      secret: "s",
      author: "Aru",
    });
  }

  it("uploads an exit-marked snapshot with the author and keepalive when hidden", async () => {
    const board = makeBoard();
    setVisibility("hidden");
    await settle();

    const calls = exitUploads(fetchMock);
    expect(calls).toHaveLength(1);
    expect(String(calls[0][0])).toContain("author=Aru");
    expect((calls[0][1] as RequestInit).keepalive).toBe(true);
    board.destroy();
  });

  it("flushes once per hidden cycle and re-arms after returning to visible", async () => {
    const board = makeBoard();

    setVisibility("hidden");
    await settle();
    expect(exitUploads(fetchMock)).toHaveLength(1);

    // Still hidden — a duplicate signal must not flush again.
    setVisibility("hidden");
    await settle();
    expect(exitUploads(fetchMock)).toHaveLength(1);

    // Foreground then background again → flushes a second time.
    setVisibility("visible");
    setVisibility("hidden");
    await settle();
    expect(exitUploads(fetchMock)).toHaveLength(2);

    board.destroy();
  });
});
