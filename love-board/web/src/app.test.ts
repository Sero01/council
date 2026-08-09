// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { mountApp, type AppEnvironment, type BoardAdapter } from "./app";

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

function environment(overrides: Partial<AppEnvironment> = {}): AppEnvironment {
  return {
    apiBase: "https://api.example",
    appUrl: "https://love.example",
    hash: "",
    storage: new MemoryStorage(),
    isAndroid: false,
    apkUrl: "/love-board.apk",
    replaceUrl: vi.fn(),
    copyText: vi.fn(async () => undefined),
    createBoard: vi.fn((): BoardAdapter => ({
      setTool: vi.fn(), setColor: vi.fn(), setSize: vi.fn(), undo: vi.fn(), clear: vi.fn(), destroy: vi.fn(),
    })),
    ...overrides,
  };
}

describe("mountApp", () => {
  beforeEach(() => {
    document.body.innerHTML = '<main id="app"></main>';
  });

  it("offers to create a private board when no session exists", () => {
    mountApp(document.querySelector("#app")!, environment());
    expect(document.body.textContent).toContain("Create our board");
  });

  it("offers the widget download only on Android", () => {
    mountApp(document.querySelector("#app")!, environment({ isAndroid: false }));
    expect(document.querySelector(".download-widget")).toBeNull();

    document.body.innerHTML = '<main id="app"></main>';
    mountApp(document.querySelector("#app")!, environment({ isAndroid: true, apkUrl: "/love-board.apk" }));
    const link = document.querySelector<HTMLAnchorElement>(".download-widget");
    expect(link).not.toBeNull();
    expect(link!.getAttribute("href")).toBe("/love-board.apk");
  });

  it("joins an invite after collecting a display name", () => {
    const env = environment({ hash: "#/join/us-two?key=rose" });
    mountApp(document.querySelector("#app")!, env);

    const name = document.querySelector<HTMLInputElement>('[name="author"]')!;
    name.value = "Parvez";
    document.querySelector<HTMLFormElement>("form")!.requestSubmit();

    expect(env.createBoard).toHaveBeenCalledOnce();
    expect(env.replaceUrl).toHaveBeenCalledWith("/");
    expect(env.storage.getItem("love-board.session")).toContain('"boardId":"us-two"');
  });

  it("cleans the invite fragment without leaving a deployment subpath", () => {
    const env = environment({
      hash: "#/join/us-two?key=rose",
      appUrl: "https://love.example/love/",
    });
    mountApp(document.querySelector("#app")!, env);
    document.querySelector<HTMLInputElement>('[name="author"]')!.value = "Parvez";
    document.querySelector<HTMLFormElement>("form")!.requestSubmit();
    expect(env.replaceUrl).toHaveBeenCalledWith("/love/");
  });

  it("restores a saved board and wires a canvas into the board adapter", () => {
    const env = environment();
    env.storage.setItem("love-board.session", JSON.stringify({
      boardId: "us-two", secret: "rose", author: "Parvez",
      apiBase: env.apiBase, appUrl: env.appUrl,
    }));
    mountApp(document.querySelector("#app")!, env);

    expect(env.createBoard).toHaveBeenCalledWith(expect.objectContaining({
      canvas: expect.any(HTMLCanvasElement),
      boardId: "us-two",
      secret: "rose",
      author: "Parvez",
    }));
    expect(document.querySelector(".toolbar")).not.toBeNull();
  });

  it("skips onboarding when reopening the invite link for a saved board", () => {
    const env = environment({ hash: "#/join/us-two?key=rose" });
    env.storage.setItem("love-board.session", JSON.stringify({
      boardId: "us-two", secret: "rose", author: "Parvez",
      apiBase: env.apiBase, appUrl: env.appUrl,
    }));
    mountApp(document.querySelector("#app")!, env);

    expect(env.createBoard).toHaveBeenCalledOnce();
    expect(document.querySelector('[name="author"]')).toBeNull();
    expect(document.querySelector(".cat-parade")).not.toBeNull();
  });
});
