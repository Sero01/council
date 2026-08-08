# Android Widget Refresh Fix Design

## Scope

Fix two Android widget behaviors without changing the web UI or Worker contract:

1. Tapping the widget must reopen the saved board without asking for a name again.
2. The widget must acquire its first snapshot promptly and refresh reliably when the user interacts with it, while retaining Android's best-effort periodic refresh.

## Root Causes

The widget currently saves the complete private invite URL as its tap target. That URL includes `#/join/<board>?key=<secret>`, so opening it re-enters the web join flow. The tap target should instead be the invite URL's origin and path, without its fragment.

Snapshot download itself is functional: the authenticated production endpoint returns a PNG and the phone can cache it. The initial and periodic downloads are submitted only through WorkManager with a network constraint. Samsung Battery Saver deferred those jobs because background network access was unavailable, leaving the empty state visible until the app became active. The web client also previously uploaded a snapshot only after a drawing change; commit `b594379` adds an initial upload after connection.

## Design

### Clean board launch URL

`BoardConfig.fromInvite` will continue extracting the board ID and secret from the private fragment, but will store a sanitized launch URL containing only the invite URI's scheme, authority, path, and query. Existing saved configurations will also be sanitized when loaded or used so installed widgets are migrated without asking the user to re-add them.

Widget taps will open the clean URL. The PWA's existing local session then identifies the user and board; commit `b594379` additionally recognizes a matching stored session if an old invite URL is opened.

### Foreground-assisted refresh

A small transparent `WidgetOpenActivity` will be the widget tap target. It will:

1. Load the widget configuration.
2. Start a one-shot snapshot fetch while the activity is foreground, avoiding background network throttling.
3. Render the downloaded snapshot if successful.
4. Open the clean PWA URL and finish.

Opening the board will not wait indefinitely for the image. The existing HTTP timeouts bound the fetch; failure preserves the last successful image and still opens the board.

The configuration activity will use the same one-shot refresh path immediately after saving. This gives a newly placed widget its first available snapshot while the app is foreground. The existing 15-minute WorkManager schedule remains as a battery-conscious best-effort background update.

### Current installation

After verification, the updated APK will be installed with `adb install -r`, preserving widget preferences. The Worker and PWA from `b594379` will be redeployed. The current widget will receive an explicit update/refresh so it does not need to be removed and added again.

## Error Handling and Privacy

- Snapshot failures keep the last cached PNG; they never replace it with an error body.
- Tapping still opens the board even when refresh fails.
- The board secret remains in app-private preferences and the authenticated request header.
- The clean tap URL does not contain the secret.
- No notification, foreground service, Firebase dependency, or aggressive polling is introduced.

## Tests and Verification

- Unit test that invite parsing produces a fragment-free launch URL, including a URL with a deployment subpath.
- Unit test that legacy configurations sanitize their launch URL.
- Existing snapshot client tests remain green.
- Android unit tests and `assembleDebug` pass with JDK 17.
- Install the APK on the connected phone and confirm the package, cached snapshot, and widget registration.
- Deploy the Worker and PWA, verify their public HTTPS endpoints, then trigger the current widget refresh.
