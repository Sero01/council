const STORAGE_KEY = "love-board.session";
const BOARD_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface Session {
  boardId: string;
  secret: string;
  author: string;
  apiBase: string;
  appUrl: string;
}

export interface Invite {
  boardId: string;
  secret: string;
}

export function createBoardCredentials(
  randomBytes: () => Uint8Array = () => crypto.getRandomValues(new Uint8Array(24)),
): Invite {
  const bytes = randomBytes();
  if (bytes.length < 16) throw new Error("at least 16 random bytes are required");
  const encoded = bytesToBase64Url(bytes);
  return {
    boardId: `board-${encoded.slice(0, 12)}`,
    secret: encoded,
  };
}

export function buildInviteUrl(session: Session): string {
  return `${session.appUrl.replace(/\/$/, "")}/#/join/${session.boardId}?key=${encodeURIComponent(session.secret)}`;
}

export function readInvite(hash: string): Invite | null {
  const match = /^#\/join\/([^?]+)\??(.*)$/.exec(hash);
  if (!match || !BOARD_ID_RE.test(match[1])) return null;

  const secret = new URLSearchParams(match[2]).get("key")?.trim() ?? "";
  if (!secret || secret.length > 256) return null;
  return { boardId: match[1], secret };
}

export function loadSession(storage: Storage): Session | null {
  const raw = storage.getItem(STORAGE_KEY);
  if (!raw) return null;

  try {
    const value: unknown = JSON.parse(raw);
    if (!isSession(value)) throw new Error("invalid session");
    return value;
  } catch {
    storage.removeItem(STORAGE_KEY);
    return null;
  }
}

export function saveSession(storage: Storage, session: Session): void {
  if (!isSession(session)) throw new Error("invalid session");
  storage.setItem(STORAGE_KEY, JSON.stringify(session));
}

export function clearSession(storage: Storage): void {
  storage.removeItem(STORAGE_KEY);
}

function isSession(value: unknown): value is Session {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.boardId === "string" &&
    BOARD_ID_RE.test(candidate.boardId) &&
    typeof candidate.secret === "string" &&
    candidate.secret.length > 0 &&
    candidate.secret.length <= 256 &&
    typeof candidate.author === "string" &&
    candidate.author.trim().length > 0 &&
    typeof candidate.apiBase === "string" &&
    isHttpUrl(candidate.apiBase) &&
    typeof candidate.appUrl === "string" &&
    isHttpUrl(candidate.appUrl)
  );
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.hostname === "localhost" || url.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
