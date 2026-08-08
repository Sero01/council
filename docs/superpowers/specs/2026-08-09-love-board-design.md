# Love Board Design

## Goal

Build a private, two-person drawing app where both partners can draw together live or leave a drawing to be discovered later. The board is a single fixed 1080×1350 portrait canvas. An Android home-screen widget displays the latest saved drawing and opens the board when tapped.

## Experience

An invite link contains a board identifier and secret in its URL fragment. On first launch, the web app stores those values locally, asks for a display name, and opens the shared board. The interface is phone-first and keeps the canvas central, with compact controls for pen, eraser, text, color, brush size, undo, and clear. Connection status and the other person's live cursor are visible without obscuring the drawing.

The board has one persistent page. Both people can draw simultaneously through a WebSocket connection. If only one person is present, their operations remain persisted and appear when the other returns.

## Architecture

- `love-board/worker/`: Cloudflare Worker and one Durable Object per board. It authenticates clients, broadcasts live operations, persists completed strokes and text, supports undo and clear, and stores the latest PNG snapshot.
- `love-board/web/`: Vite/TypeScript progressive web app. It renders the fixed logical canvas responsively, owns the toolbar and onboarding, and uses the existing `BoardClient` for drawing and synchronization.
- `love-board/android/`: minimal Android app widget. It reads board credentials from local preferences, conditionally fetches the latest snapshot using its ETag, displays the image, and opens the installed PWA when tapped.

These units share only the documented HTTP/WebSocket contracts. The Android widget does not interpret drawing operations, and the Worker does not render canvas content.

## Privacy and Authentication

Invite links use a fragment such as `/#/join/<boardId>?key=<secret>`, preventing the secret from appearing in HTTP requests and ordinary referrer headers. The PWA extracts and stores the credentials locally. WebSocket authentication occurs in the first message; snapshot requests use `Authorization: Bearer <secret>`. The Durable Object uses trust on first use: the first valid secret presented claims a new board.

Secrets are never placed in service-worker caches. The service worker caches static application assets only. Snapshot responses are private and revalidated using ETags.

## Worker Contract

- `GET /api/boards/:boardId/ws`: WebSocket upgrade. First client frame is `{t:"auth", secret, author}`.
- `PUT /api/boards/:boardId/snapshot`: authenticated PNG upload, maximum 2 MB. Returns an ETag.
- `GET /api/boards/:boardId/snapshot`: authenticated current PNG. Honors `If-None-Match` and may return 304.

Board operations are an append-only log of strokes and text. In-progress stroke and cursor messages are ephemeral. Undo removes the requesting author's latest persisted operation; clear removes all operations.

## PWA

The web app uses a standalone portrait manifest, install icons, a theme color, and an offline app shell. The canvas scales down to the available viewport while retaining 1080×1350 logical coordinates. Its wrapper is positioned for inline text placement, and the canvas has a white CSS background because erasing produces transparency.

The toolbar is touch-friendly and includes pen, eraser, text, color swatches, a size control, undo, and a guarded clear action. Credentials are accepted from the invite fragment or restored locally. Missing credentials show a setup screen rather than connecting to an invalid board.

## Android Widget

The Android module provides a fixed-image home-screen widget backed by periodic WorkManager refreshes. It sends bearer authentication, retains the last ETag, and preserves the last successful image during temporary network failures. Tapping the widget opens the PWA board URL. Configuration stores the board URL, board ID, and secret locally on the device.

Android scheduling is best-effort, so the widget is a recent snapshot rather than a frame-perfect live surface. The PWA remains the live drawing experience.

## Error Handling

The PWA reports connecting, connected, and offline states and lets `BoardClient` reconnect with backoff. Invalid or expired credentials produce a clear reset/rejoin path. Snapshot upload failures do not interrupt drawing. The widget keeps its previous image when refresh fails and retries through its normal schedule.

## Testing

- Unit-test credential parsing, stored-session restoration, toolbar-to-board commands, and widget snapshot response handling.
- Verify the Worker type-checks and test its authentication, persistence, undo/clear, snapshot size limit, and ETag behavior.
- Build the PWA and confirm its manifest and service worker assets are emitted.
- Build the Android debug APK and test widget configuration, refresh, cached fallback, and tap-through where an Android SDK is available.
- Perform a two-client smoke test for live strokes, text, erasing, reconnection, persistence, and snapshot refresh.

## Scope

The first version intentionally excludes multiple pages, infinite canvas, accounts, public discovery, image import, chat, audio, and edit history beyond per-author undo. It delivers one durable private board, simultaneous drawing, asynchronous surprises, PWA installation, and an Android latest-drawing widget.
