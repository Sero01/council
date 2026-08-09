import "./styles.css";
import { mountApp } from "./app";
import { BoardClient } from "./board/board";

const root = document.querySelector<HTMLElement>("#app");
if (!root) throw new Error("app root missing");

const configuredApi = import.meta.env.VITE_API_BASE?.trim();
const apiBase = configuredApi || (import.meta.env.DEV ? "http://localhost:8787" : window.location.origin);
const appUrl = new URL(import.meta.env.BASE_URL, window.location.origin).toString();

mountApp(root, {
  apiBase,
  appUrl,
  hash: window.location.hash,
  storage: window.localStorage,
  isAndroid: /Android/i.test(navigator.userAgent),
  apkUrl: `${import.meta.env.BASE_URL}love-board.apk`,
  replaceUrl: (url) => window.history.replaceState(null, "", url),
  copyText: (text) => navigator.clipboard.writeText(text),
  createBoard: (options) => new BoardClient(options),
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
  });
}
