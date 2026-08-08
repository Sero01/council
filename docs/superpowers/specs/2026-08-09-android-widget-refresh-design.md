# Android Widget Refresh and FCM Push Design

## Scope

Fix two Android widget behaviors and add peer-only server push:

1. Tapping the widget must reopen the saved board without asking for a name again.
2. The widget must acquire its first snapshot promptly and update soon after the other person changes the board.
3. Each remote update displays one friendly emoji notification selected from a rotating, non-repeating list.

## Root Causes

The widget currently saves the complete private invite URL as its tap target. That URL includes `#/join/<board>?key=<secret>`, so opening it re-enters the web join flow. The tap target should instead be the invite URL's origin and path, without its fragment.

Snapshot download itself is functional: the authenticated production endpoint returns a PNG and the phone can cache it. The initial and periodic downloads are submitted only through WorkManager with a network constraint. Samsung Battery Saver deferred those jobs because background network access was unavailable, leaving the empty state visible until the app became active. The web client also previously uploaded a snapshot only after a drawing change; commit `b594379` adds an initial upload after connection.

## Approaches Considered

Direct Firebase Cloud Messaging (FCM) HTTP v1 calls from the Durable Object are recommended. The Durable Object already owns authenticated board state, knows the author of each mutation, and receives each completed snapshot. Keeping registration and dispatch there minimizes moving parts.

A Firebase Function bridge would separate Google credentials from Cloudflare but would add another deployed service and request boundary. A Cloudflare Queue would improve retry isolation but is unnecessary at this two-person scale. Push failures are non-destructive because foreground-assisted and periodic refresh remain available.

## Design

### Clean board launch URL

`BoardConfig.fromInvite` will continue extracting the board ID and secret from the private fragment, but will store a sanitized launch URL containing only the invite URI's scheme, authority, path, and query. Existing saved configurations will also be sanitized when loaded or used so installed widgets are migrated without asking the user to re-add them.

Widget taps will open the clean URL. The PWA's existing local session then identifies the user and board; commit `b594379` additionally recognizes a matching stored session if an old invite URL is opened.

### Device registration and peer exclusion

Widget configuration asks for the user's board display name once. The Android app obtains its current FCM registration token and sends an authenticated registration request containing the token, a random installation ID, and the normalized display name. Registration is idempotent, and token refresh replaces the previous token for that installation.

The Durable Object stores a bounded set of device registrations for the board. Tokens and installation IDs are never returned by its public API. Display names are trimmed, length-limited, and compared case-insensitively so a mutation never notifies devices registered to its author. This is intentionally a two-person identity model rather than a general account system.

The device API contract is:

- `PUT /api/boards/:boardId/devices/:installationId` with Bearer board secret and JSON `{ token, author }` registers or replaces a token.
- `DELETE /api/boards/:boardId/devices/:installationId` with Bearer board secret unregisters that installation.

### Snapshot-ordered FCM dispatch

The Durable Object records the normalized author when it persists a stroke, undo, or clear. It does not push immediately, because the corresponding PNG may not have arrived yet. The next authenticated snapshot `PUT` consumes that pending author and sends one collapsed FCM data message to all registrations except matching authors. Subsequent duplicate snapshot uploads do not produce duplicate notifications.

The FCM message contains only the board ID and display name; it never contains the board secret, FCM tokens, drawing operations, or image bytes. The collapse key is derived from the board so a burst of changes coalesces. The message is high priority and produces a visible notification, matching Firebase's intended use for high-priority delivery.

FCM HTTP v1 authentication uses a dedicated Firebase service account. Its project ID, client email, and private key are stored as encrypted Cloudflare Worker secrets and are not committed. Invalid or unregistered FCM tokens are removed. Transient push failures retain the registration and do not fail the snapshot upload.

### Android push handling and notifications

`FirebaseMessagingService` handles board-update data messages. It immediately shows the small user-visible notification and enqueues an expedited one-shot WorkManager refresh, which downloads the bounded snapshot and renders every widget for that board. This keeps network work outside FCM's short callback window while using the temporary scheduling allowance associated with a high-priority message.

Each widget keeps a shuffled deck of notification templates and consumes every entry before reshuffling, avoiding immediate repeats across cycles. Initial templates include:

- `🐾 {name} left you a doodle`
- `🎨 A tiny surprise from {name}`
- `💌 Your Love Board has new love`
- `🐱 Paws up — {name} drew something`
- `✨ A little pixel magic arrived`
- `🌷 Something sweet is waiting`
- `🖍️ {name} added to your canvas`
- `💖 Your shared board just changed`

Android 13 and newer requires notification permission. Configuration requests it with a concise explanation; denying it leaves silent/best-effort refresh and all fallback paths functional.

### Foreground-assisted refresh and fallback

A small transparent `WidgetOpenActivity` will be the widget tap target. It will:

1. Load the widget configuration.
2. Start a one-shot snapshot fetch while the activity is foreground, avoiding background network throttling.
3. Render the downloaded snapshot if successful.
4. Open the clean PWA URL and finish.

Opening the board will not wait indefinitely for the image. The existing HTTP timeouts bound the fetch; failure preserves the last successful image and still opens the board.

The configuration activity uses the same one-shot refresh path immediately after saving. This gives a newly placed widget its first available snapshot while the app is foreground. The existing 15-minute WorkManager schedule remains as a battery-conscious fallback if FCM is delayed, disabled, or unavailable.

### Current installation

After verification, the updated APK will be installed with `adb install -r`, preserving widget preferences. Existing widgets will require one reconfiguration to supply the display name, grant notification permission, and register their installation. The Worker and PWA from `b594379` will be redeployed together with the FCM backend.

## Error Handling and Privacy

- Snapshot failures keep the last cached PNG; they never replace it with an error body.
- Tapping still opens the board even when refresh fails.
- The board secret remains in app-private preferences and the authenticated request header.
- The clean tap URL does not contain the secret.
- FCM tokens are app-instance identifiers and are stored only in the board's Durable Object.
- Notification content is generic and does not include drawing content or the private invite link.
- No foreground service or aggressive polling is introduced.

## Tests and Verification

- Unit test that invite parsing produces a fragment-free launch URL, including a URL with a deployment subpath.
- Unit test that legacy configurations sanitize their launch URL.
- Existing snapshot client tests remain green.
- Worker tests cover authenticated device registration, idempotent token replacement, peer exclusion, snapshot-before-push ordering, duplicate suppression, and invalid-token removal.
- Android tests cover registration payloads, token replacement, notification deck exhaustion/non-repetition, and push routing.
- Android unit tests and `assembleDebug` pass with JDK 17.
- Install the APK on the connected phone and confirm notification permission, FCM registration, cached snapshot, clean widget opening, and widget registration.
- Deploy the Worker and PWA, verify their public HTTPS endpoints, send a test mutation, and confirm the other registered device receives one notification and refreshes.
