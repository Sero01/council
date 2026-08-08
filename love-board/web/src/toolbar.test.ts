// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { mountToolbar, type ToolbarBoard } from "./toolbar";

function fakeBoard(): ToolbarBoard {
  return {
    setTool: vi.fn(),
    setColor: vi.fn(),
    setSize: vi.fn(),
    undo: vi.fn(),
    clear: vi.fn(),
  };
}

describe("mountToolbar", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="toolbar"></div>';
  });

  it("selects drawing tools and exposes the active choice", () => {
    const board = fakeBoard();
    const root = document.querySelector<HTMLElement>("#toolbar")!;
    mountToolbar(root, board);

    root.querySelector<HTMLButtonElement>('[data-tool="eraser"]')!.click();
    expect(board.setTool).toHaveBeenCalledWith("eraser");
    expect(root.querySelector('[data-tool="eraser"]')!.getAttribute("aria-pressed")).toBe("true");

    root.querySelector<HTMLButtonElement>('[data-tool="pen"]')!.click();
    expect(board.setTool).toHaveBeenCalledWith("pen");
    expect(root.querySelector('[data-tool="text"]')).toBeNull();
  });

  it("updates color and brush size", () => {
    const board = fakeBoard();
    const root = document.querySelector<HTMLElement>("#toolbar")!;
    mountToolbar(root, board);

    root.querySelector<HTMLButtonElement>('[data-color="#ff5d8f"]')!.click();
    expect(board.setColor).toHaveBeenCalledWith("#ff5d8f");

    const size = root.querySelector<HTMLInputElement>('[data-size]')!;
    size.value = "18";
    size.dispatchEvent(new Event("input", { bubbles: true }));
    expect(board.setSize).toHaveBeenCalledWith(18);
  });

  it("runs undo and guards clear behind confirmation", () => {
    const board = fakeBoard();
    const root = document.querySelector<HTMLElement>("#toolbar")!;
    mountToolbar(root, board);

    root.querySelector<HTMLButtonElement>('[data-action="undo"]')!.click();
    expect(board.undo).toHaveBeenCalledOnce();

    vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const clear = root.querySelector<HTMLButtonElement>('[data-action="clear"]')!;
    clear.click();
    expect(board.clear).not.toHaveBeenCalled();
    clear.click();
    expect(board.clear).toHaveBeenCalledOnce();
  });

  it("removes listeners when cleaned up", () => {
    const board = fakeBoard();
    const root = document.querySelector<HTMLElement>("#toolbar")!;
    const cleanup = mountToolbar(root, board);
    cleanup();

    root.querySelector<HTMLButtonElement>('[data-tool="pen"]')!.click();
    expect(board.setTool).not.toHaveBeenCalled();
  });
});
