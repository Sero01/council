import { catParade } from "./cats";
import { buildInviteUrl, clearSession, createBoardCredentials, loadSession, readInvite, saveSession, type Session } from "./session";
import { mountToolbar, type ToolbarBoard } from "./toolbar";

export interface BoardAdapter extends ToolbarBoard {
  destroy(): void;
}

export interface BoardFactoryOptions {
  canvas: HTMLCanvasElement;
  apiBase: string;
  boardId: string;
  secret: string;
  author: string;
  onStatus(status: "connecting" | "open" | "closed"): void;
  onPeerCursor(x: number, y: number | null): void;
  onPresence(count: number, names: string[]): void;
}

export interface AppEnvironment {
  apiBase: string;
  appUrl: string;
  hash: string;
  storage: Storage;
  isAndroid: boolean;
  apkUrl: string;
  replaceUrl(url: string): void;
  copyText(text: string): Promise<void>;
  createBoard(options: BoardFactoryOptions): BoardAdapter;
}

export function mountApp(root: HTMLElement, env: AppEnvironment): () => void {
  const invite = readInvite(env.hash);
  const stored = loadSession(env.storage);
  // Skip onboarding whenever we already have a session — even if the widget
  // reopened the invite link — as long as it's for the same board.
  if (stored && (!invite || invite.boardId === stored.boardId)) return mountBoard(root, env, stored);

  root.innerHTML = `
    <section class="welcome-card">
      <div class="heart-mark" aria-hidden="true">♥</div>
      <p class="eyebrow">A tiny place for two</p>
      <h1>${invite ? "You’ve been invited" : "Draw closer, together"}</h1>
      <p>${invite ? "Choose the name your person will see while you draw." : "Make one private page where you can draw live or leave each other surprises."}</p>
      <form class="join-form">
        <label>Your name<input name="author" maxlength="40" autocomplete="nickname" required placeholder="Your name"></label>
        <button class="primary-button" type="submit">${invite ? "Join our board" : "Create our board"}</button>
      </form>
      ${env.isAndroid ? `<a class="download-widget" href="${env.apkUrl}" download>⬇ Download the phone widget</a>` : ""}
    </section>
  `;

  const form = root.querySelector<HTMLFormElement>("form")!;
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    const author = new FormData(form).get("author")?.toString().trim();
    if (!author) return;
    const credentials = invite ?? createBoardCredentials();
    const session: Session = {
      ...credentials,
      author: author.slice(0, 40),
      apiBase: env.apiBase.replace(/\/$/, ""),
      appUrl: env.appUrl,
    };
    saveSession(env.storage, session);
    env.replaceUrl(new URL(session.appUrl).pathname || "/");
    mountBoard(root, env, session);
  };
  form.addEventListener("submit", onSubmit);
  return () => form.removeEventListener("submit", onSubmit);
}

function mountBoard(root: HTMLElement, env: AppEnvironment, session: Session): () => void {
  root.innerHTML = `
    <section class="board-screen">
      <header class="board-header">
        <div>
          <p class="eyebrow">Aru and Ashu's Canvas</p>
          <h1>Love Board</h1>
          <div class="cat-parade" data-cats aria-label="People here">${catParade([session.author])}</div>
        </div>
        <div class="header-actions">
          <span class="connection" data-status>Connecting…</span>
          <button class="quiet-button" type="button" data-share>Invite</button>
          <button class="quiet-button" type="button" data-leave>Leave</button>
        </div>
      </header>
      <div class="canvas-stage">
        <div class="canvas-wrap">
          <canvas aria-label="Shared drawing board"></canvas>
          <span class="peer-cursor" aria-hidden="true">♥</span>
        </div>
      </div>
      <div data-toolbar></div>
      <p class="hint">Draw together now, or leave something lovely for later.</p>
    </section>
  `;

  const canvas = root.querySelector<HTMLCanvasElement>("canvas")!;
  const status = root.querySelector<HTMLElement>("[data-status]")!;
  const peerCursor = root.querySelector<HTMLElement>(".peer-cursor")!;
  const cats = root.querySelector<HTMLElement>("[data-cats]")!;
  const board = env.createBoard({
    canvas,
    apiBase: session.apiBase,
    boardId: session.boardId,
    secret: session.secret,
    author: session.author,
    onStatus: (value) => {
      status.textContent = value === "open" ? "Together" : value === "connecting" ? "Connecting…" : "Offline";
      status.dataset.state = value;
    },
    onPeerCursor: (x, y) => {
      peerCursor.hidden = y === null;
      if (y === null) return;
      peerCursor.style.left = `${(x / 1080) * 100}%`;
      peerCursor.style.top = `${(y / 1350) * 100}%`;
    },
    onPresence: (count, names) => {
      // Prefer names; fall back to nameless cats if an older Worker sent only a count.
      cats.innerHTML = catParade(names.length ? names : new Array(count).fill(""));
      cats.dataset.count = String(count);
    },
  });
  const unmountToolbar = mountToolbar(root.querySelector<HTMLElement>("[data-toolbar]")!, board);

  const share = root.querySelector<HTMLButtonElement>("[data-share]")!;
  const onShare = async () => {
    await env.copyText(buildInviteUrl(session));
    share.textContent = "Copied!";
    window.setTimeout(() => { share.textContent = "Invite"; }, 1400);
  };
  share.addEventListener("click", onShare);

  const leave = root.querySelector<HTMLButtonElement>("[data-leave]")!;
  const onLeave = () => {
    unmountToolbar();
    board.destroy();
    clearSession(env.storage);
    mountApp(root, { ...env, hash: "" });
  };
  leave.addEventListener("click", onLeave);

  return () => {
    share.removeEventListener("click", onShare);
    leave.removeEventListener("click", onLeave);
    unmountToolbar();
    board.destroy();
  };
}
