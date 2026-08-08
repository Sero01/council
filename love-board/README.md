# Love Board

A private drawing space for two people. Draw together in real time, leave surprises for later, install the web app on a phone, and show the latest shared drawing in an Android home-screen widget.

## Project layout

- `worker/` — Cloudflare Worker and Durable Object for WebSockets, persistence, and PNG snapshots.
- `web/` — phone-first TypeScript PWA and drawing toolbar.
- `android/` — native Android home-screen widget that displays the latest PNG.

The logical board is one fixed 1080×1350 portrait page.

## 1. Run and deploy the Worker

You need a Cloudflare account with Workers and Durable Objects enabled.

```bash
cd love-board/worker
npm install
npm run dev
```

For production:

```bash
npx wrangler login
npm run deploy
```

Keep the resulting HTTPS Worker URL, such as `https://love-board.<account>.workers.dev`.

## 2. Run and deploy the PWA

```bash
cd love-board/web
npm install
VITE_API_BASE=http://localhost:8787 npm run dev
```

For a production build, point the web app at the deployed Worker:

```bash
VITE_API_BASE=https://love-board.example.workers.dev npm run build
```

Deploy `love-board/web/dist/` to any static HTTPS host. If it is hosted below a URL subpath, pass Vite's `--base` option when building. The PWA defaults to same-origin API requests in production when `VITE_API_BASE` is omitted.

Open the deployed site, enter your name, and choose **Create our board**. The **Invite** button copies a private link for the second person. The credential lives after `#` so browsers do not send it as part of ordinary HTTP requests.

In Android Chrome, open the site, use **Add to Home screen** or **Install app**, and confirm. This installs the live drawing experience as a standalone PWA.

## 3. Build and add the Android widget

The native module targets Android 16 / API 36 and requires JDK 17, Android SDK 36, and Gradle 8.13. Open `love-board/android/` in Android Studio, let it sync, then build and install the app on the Android phone.

Long-press the home screen, choose **Widgets**, find **Love Board**, and place it. Its configuration screen asks for:

1. The private invite link copied from the PWA.
2. The deployed Worker API URL.

The widget downloads the latest authenticated PNG immediately and then schedules best-effort refreshes every 15 minutes. It retains the last successful image while offline. Tapping it opens the live board. Android controls the exact background schedule, so the widget is intentionally a recent snapshot rather than a live canvas.

This environment did not contain Java or an Android SDK, so the Android module could not be compiled here. Run the unit tests from Android Studio or, after generating/using a Gradle wrapper, with `gradle test`.

## Privacy notes

- Anyone with the invite link can access this board; send it only to your partner.
- The first secret used for a new board claims it. Board IDs and secrets are generated with browser cryptography.
- The PWA stores its board secret in local storage. The widget stores its configuration in app-private Android preferences.
- Clearing browser/app data removes local access but does not erase Durable Object state.
- **Clear** deletes all persisted drawing operations for both people. There is no recovery history in this version.

## Verification

Web:

```bash
cd love-board/web
npm test
npm run build
npm audit --audit-level=high
```

Worker:

```bash
cd love-board/worker
npm install
npm run typecheck
```

Android (with JDK 17, SDK 36, and Gradle 8.13 installed):

```bash
cd love-board/android
gradle test
gradle assembleDebug
```
