import { describe, expect, it } from "vitest";
import {
  buildInviteUrl,
  clearSession,
  createBoardCredentials,
  loadSession,
  readInvite,
  saveSession,
  type Session,
} from "./session";

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() {
    return this.values.size;
  }
  clear() {
    this.values.clear();
  }
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

const session: Session = {
  boardId: "us-two",
  secret: "rose-petal",
  author: "Parvez",
  apiBase: "https://love-board.example.workers.dev",
  appUrl: "https://love.example",
};

describe("readInvite", () => {
  it("reads board credentials from a join fragment", () => {
    expect(readInvite("#/join/us-two?key=rose-petal")).toEqual({
      boardId: "us-two",
      secret: "rose-petal",
    });
  });

  it("rejects unsafe board identifiers and empty secrets", () => {
    expect(readInvite("#/join/bad%2Fid?key=rose-petal")).toBeNull();
    expect(readInvite("#/join/us-two?key=")).toBeNull();
  });
});

describe("invites", () => {
  it("builds a fragment-only credential link", () => {
    expect(buildInviteUrl(session)).toBe(
      "https://love.example/#/join/us-two?key=rose-petal",
    );
  });

  it("creates URL-safe, non-empty credentials", () => {
    const credentials = createBoardCredentials(() => new Uint8Array(24).fill(7));
    expect(credentials.boardId).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(credentials.secret).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(credentials.secret.length).toBeGreaterThan(20);
  });
});

describe("session persistence", () => {
  it("round-trips a valid session", () => {
    const storage = new MemoryStorage();
    saveSession(storage, session);
    expect(loadSession(storage)).toEqual(session);
  });

  it("discards malformed stored data", () => {
    const storage = new MemoryStorage();
    storage.setItem("love-board.session", "not-json");
    expect(loadSession(storage)).toBeNull();
    expect(storage.length).toBe(0);
  });

  it("clears a saved session", () => {
    const storage = new MemoryStorage();
    saveSession(storage, session);
    clearSession(storage);
    expect(loadSession(storage)).toBeNull();
  });
});
