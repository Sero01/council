# Widget APK Download and Exit Refresh Design

## Scope

Ship three related improvements:

1. Offer the Android widget APK from the Love Board PWA.
2. Refresh the drawer's own widget silently when they leave the board, after the final canvas snapshot is stored.
3. Remove the Worker URL from widget setup by using the production Worker URL in the Android app.

The existing peer-notification policy remains unchanged: a visible doodle notification goes only to the other person, and only while that person is offline.

## APK Distribution and Signing

The Android download button links to `love-board.apk` on the same Cloudflare Pages origin. It is shown only on Android. A release build script will build the APK and copy it into `web/public/love-board.apk` before the PWA production build so Vite includes it in `dist/`. The generated APK is a deployment artifact and is not committed to Git.

The APK will use a new dedicated signing key stored outside the repository with restrictive filesystem permissions. Gradle will read the keystore path and credentials from an uncommitted local properties file or environment variables. No signing secret or private key will enter source control or Cloudflare Pages.

Android's `versionCode` will increase and `versionName` will identify the first downloadable release. Because the signing identity changes, existing debug-signed installations cannot upgrade in place. Both current phones must uninstall the debug build and configure the release-signed widget once. Later downloads signed with the same key will install as ordinary updates and preserve widget data.

## Hardcoded Worker Endpoint

The Android app will define the production API base as:

```text
https://love-board.126ahmedparvez.workers.dev
```

Widget configuration will ask only for the private invite link and the user's display name. The API URL field and its validation will be removed. This URL is public configuration, not a credential.

The board secret from the invite link and the Firebase service-account JSON are credentials and will not be hardcoded. The board secret stays in app-private Android preferences; the Firebase key stays in the encrypted Cloudflare Worker secret.

## Exit Snapshot and Silent Self-Refresh

### PWA

The board client will listen for `visibilitychange` and `pagehide`. When the document becomes hidden, it will cancel the normal 1.5-second debounce and immediately export and upload the latest flattened PNG with an exit marker and the authenticated session author. The request will use `keepalive` as a best-effort browser shutdown aid. Duplicate hidden/pagehide signals within one background cycle will collapse into one exit upload; returning to visible state resets that guard.

Browser shutdown work is inherently best-effort. `visibilitychange` provides the primary opportunity before the page freezes, while `pagehide`, normal debounced uploads, peer FCM, tap-to-refresh, and the 15-minute Android schedule remain fallbacks.

### Worker

An authenticated snapshot `PUT` marked as an exit upload stores the PNG first, then schedules two independent FCM decisions:

- Existing doodle flow: if there is a pending mutation, notify only the offline peer with `{ type: "doodle", boardId, author }`.
- Exit self-refresh flow: send `{ type: "refresh", boardId }` only to registered devices whose normalized author matches the exiting author.

The `refresh` message is high priority but data-only and produces no visible notification. Sends are deduplicated by FID and use a board-specific collapse key. Failed push delivery never fails snapshot storage. Invalid FIDs are removed under the existing rules.

The exit author is treated as display identity, consistent with the current two-person model. The request remains protected by the board Bearer secret, author length limits, and normalization.

### Android

The FCM parser will accept two payload types:

- `doodle`: refresh matching widgets and show the rotating emoji notification.
- `refresh`: refresh matching widgets silently and never create a notification.

Both paths enqueue the existing expedited `WidgetRefreshWorker`. The snapshot client, cached-image behavior, widget rendering, and periodic fallback do not change.

## Error Handling and Privacy

- Exit upload failure preserves the last successful server snapshot and Android widget image.
- A failed or delayed silent FCM delivery falls back to widget tap and periodic refresh.
- The APK contains the public Worker URL and Firebase Android client configuration, but no board secret, service-account key, or signing private key.
- Downloading remains an Android sideload: the browser may require one-time permission to install unknown apps and explicit user confirmation.
- Notification permission is not required for silent refresh, although Android background delivery remains subject to platform scheduling behavior.

## Verification

- Web tests cover Android-only download rendering, the same-origin APK URL, one exit flush per hidden cycle, and reset after returning visible.
- Worker tests cover exit endpoint authentication, self-only FID targeting, author normalization, no visible peer payload for self-refresh, deduplication, and coexistence with the existing offline-peer doodle flow.
- Android tests cover `refresh` parsing, matching-board expedited work, and the absence of notification creation for `refresh`; existing `doodle` notification tests remain green.
- `assembleRelease` produces a signed APK, and `apksigner verify --print-certs` succeeds.
- The Pages artifact serves `/love-board.apk` with HTTP 200 and an Android package MIME type or generic binary MIME type.
- On a release-signed phone install, leaving the PWA after a drawing updates the user's own widget silently; an offline peer still receives one visible doodle notification.

