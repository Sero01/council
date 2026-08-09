# Widget Download and Exit Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Serve a dedicated release-signed widget APK from the PWA, simplify widget setup with a fixed Worker URL, and silently refresh the drawer's widget after the PWA stores its exit snapshot.

**Architecture:** The PWA performs one keepalive snapshot upload per hidden cycle and marks it as an exit upload. The Durable Object stores that image, keeps the existing offline-peer notification flow, and additionally sends a data-only `refresh` message to the exiting author's own FIDs. Android routes both push types to the existing expedited refresh worker but creates a notification only for `doodle`. A release build script signs with an external keystore and stages the APK into Vite's public directory for Pages deployment.

**Tech Stack:** TypeScript/Vite/Vitest, Cloudflare Workers and Durable Objects, Firebase Cloud Messaging HTTP v1, Kotlin/Android SDK 36, WorkManager, Gradle 8.13, `apksigner`.

## Global Constraints

- Claude owns `love-board/web/` and `love-board/worker/`; Codex owns `love-board/android/`, release artifact staging, documentation, and deployment.
- The production Worker URL is exactly `https://love-board.126ahmedparvez.workers.dev`.
- The board secret, Firebase service-account key, keystore, and signing passwords must never be committed or printed.
- Visible `doodle` notifications remain peer-only and offline-only.
- `refresh` updates only the exiting author's widgets and never creates a notification.
- The new signing identity requires a one-time uninstall and widget reconfiguration on existing debug-signed installations.
- Generated `love-board.apk` is a deployment artifact and is not committed.

---

### Task 1: Correct and Verify Exit Snapshot Targeting (Claude)

**Files:**
- Modify: `love-board/web/src/board/board.ts`
- Test: `love-board/web/src/board/board.test.ts`
- Modify: `love-board/worker/src/board.ts`
- Modify: `love-board/worker/src/logic.ts`
- Test: `love-board/worker/test/logic.test.ts`
- Test: `love-board/worker/test/board.test.ts`

**Interfaces:**
- Consumes: authenticated board session `{ boardId, secret, author }`.
- Produces: `PUT /api/boards/:boardId/snapshot?reason=exit&author=<name>` and FCM data `{ type: "refresh", boardId }` targeted only to matching-author FIDs.

- [ ] **Step 1: Add failing PWA lifecycle tests**

Test that `visibilitychange` to hidden triggers one exit upload, `pagehide` in the same hidden cycle does not duplicate it, returning visible resets the guard, and a second hidden cycle triggers another upload.

```ts
documentVisibility("hidden");
document.dispatchEvent(new Event("visibilitychange"));
window.dispatchEvent(new Event("pagehide"));
expect(exitUploads()).toBe(1);
documentVisibility("visible");
document.dispatchEvent(new Event("visibilitychange"));
documentVisibility("hidden");
document.dispatchEvent(new Event("visibilitychange"));
expect(exitUploads()).toBe(2);
```

- [ ] **Step 2: Run the focused web test and verify RED**

Run: `cd love-board/web && npm test -- src/board/board.test.ts`

Expected: the second hidden cycle remains suppressed because the current time-based guard does not reset on visible.

- [ ] **Step 3: Replace the time throttle with a hidden-cycle guard**

Use a boolean such as `exitFlushed`; set it after the first hidden/pagehide signal and reset it only when `visibilitychange` reports `visible`. Cancel any pending snapshot timer before the exit upload and retain `keepalive: true`.

- [ ] **Step 4: Add failing Worker tests for per-author independence**

```ts
await refreshOwn("board-two-exits", "Aru");
await refreshOwn("board-two-exits", "Ashu");
expect(sentFids()).toEqual(["fid-aru", "fid-ashu"]);
```

Also assert matching is normalized, duplicate FIDs send once, and `refresh` contains no notification content.

- [ ] **Step 5: Run focused Worker tests and verify RED**

Run: `cd love-board/worker && npm test -- test/logic.test.ts test/board.test.ts`

Expected: Ashu's immediate refresh is suppressed by the single Durable Object cooldown.

- [ ] **Step 6: Make exit refresh independent per author**

Remove the global `lastRefreshAt` throttle or key it by normalized author. Prefer no server cooldown because the web hidden-cycle guard and FCM collapse key already coalesce duplicates. Preserve invalid-FID cleanup and failure isolation.

- [ ] **Step 7: Verify and commit the web/Worker correction**

Run:

```bash
cd love-board/web && npm test && npm run build
cd ../worker && npm test && npm run typecheck && npx wrangler deploy --dry-run
```

Commit: `fix(love-board): preserve every exit refresh cycle`

---

### Task 2: Android Silent Push Routing (Codex)

**Files:**
- Modify: `love-board/android/app/src/main/java/dev/loveboard/widget/PushMessage.kt`
- Modify: `love-board/android/app/src/main/java/dev/loveboard/widget/LoveBoardMessagingService.kt`
- Test: `love-board/android/app/src/test/java/dev/loveboard/widget/PushMessageTest.kt`
- Create: `love-board/android/app/src/test/java/dev/loveboard/widget/PushBehaviorTest.kt`

**Interfaces:**
- Consumes: FCM data `{ type: "doodle", boardId, author }` or `{ type: "refresh", boardId }`.
- Produces: matching-widget expedited work for either type; notification content only for `doodle`.

- [ ] **Step 1: Write failing parser and behavior tests**

Define a sealed push model and test these cases:

```kotlin
assertEquals(
    PushMessage.Refresh("us-two"),
    PushMessage.from(mapOf("type" to "refresh", "boardId" to "us-two")),
)
assertFalse(PushBehavior.shouldNotify(PushMessage.Refresh("us-two")))
assertTrue(PushBehavior.shouldNotify(PushMessage.Doodle("us-two", "Aru")))
```

Retain rejection tests for unsafe board IDs, missing doodle authors, and unknown types.

- [ ] **Step 2: Run focused tests and verify RED**

Run: `cd love-board/android && ./gradlew test --tests dev.loveboard.widget.PushMessageTest --tests dev.loveboard.widget.PushBehaviorTest`

Expected: compilation fails because `Refresh`, `Doodle`, and `PushBehavior` do not exist.

- [ ] **Step 3: Implement the minimal sealed model and policy**

```kotlin
sealed interface PushMessage {
    val boardId: String
    data class Doodle(override val boardId: String, val author: String) : PushMessage
    data class Refresh(override val boardId: String) : PushMessage
}

object PushBehavior {
    fun shouldNotify(push: PushMessage) = push is PushMessage.Doodle
}
```

Update `onMessageReceived` to enqueue matching widget refreshes for both variants and invoke `showNotification` only for `Doodle`.

- [ ] **Step 4: Run Android tests and commit**

Run: `cd love-board/android && ./gradlew test`

Expected: all Android unit tests pass.

Commit: `feat(android): handle silent widget refresh pushes`

---

### Task 3: Hardcode the Production Worker URL (Codex)

**Files:**
- Modify: `love-board/android/app/src/main/java/dev/loveboard/widget/BoardConfig.kt`
- Modify: `love-board/android/app/src/main/java/dev/loveboard/widget/WidgetConfigActivity.kt`
- Modify: `love-board/android/app/src/main/res/layout/activity_widget_config.xml`
- Modify: `love-board/android/app/src/main/res/values/strings.xml`
- Modify: `love-board/android/app/src/test/java/dev/loveboard/widget/BoardConfigTest.kt`

**Interfaces:**
- Consumes: private invite URL and display name.
- Produces: `BoardConfig.fromInvite(inviteUrl: String, author: String)` with `apiBase = PRODUCTION_API_BASE`.

- [ ] **Step 1: Write failing configuration tests**

```kotlin
val config = BoardConfig.fromInvite(
    "https://love-board-web.pages.dev/#/join/us-two?key=rose", "Aru")
assertEquals(BoardConfig.PRODUCTION_API_BASE, config?.apiBase)
assertEquals("https://love-board.126ahmedparvez.workers.dev", config?.apiBase)
```

- [ ] **Step 2: Run focused tests and verify RED**

Run: `cd love-board/android && ./gradlew test --tests dev.loveboard.widget.BoardConfigTest`

Expected: compilation fails because the two-argument factory and constant do not exist.

- [ ] **Step 3: Implement fixed endpoint and simplify configuration UI**

Add:

```kotlin
const val PRODUCTION_API_BASE = "https://love-board.126ahmedparvez.workers.dev"
```

Remove the API `EditText`, stop reading/prefilling it, call the new two-argument factory, and update help/error copy to mention only the invite link and exact board name. Continue storing `apiBase` so existing internal interfaces remain stable.

- [ ] **Step 4: Run Android tests and commit**

Run: `cd love-board/android && ./gradlew test`

Expected: all Android unit tests pass.

Commit: `refactor(android): use production Worker endpoint`

---

### Task 4: Dedicated Release Signing and Pages APK Artifact (Codex)

**Files:**
- Modify: `love-board/android/app/build.gradle.kts`
- Modify: `.gitignore`
- Create: `love-board/android/scripts/build-release-apk.sh`
- Modify: `love-board/README.md`
- Generated, ignored: `love-board/web/public/love-board.apk`
- External secret: `/home/parvez/.config/love-board/release.jks`
- External secret: `/home/parvez/.config/love-board/signing.properties`

**Interfaces:**
- Consumes: external signing properties containing `storeFile`, `storePassword`, `keyAlias`, and `keyPassword`.
- Produces: signed `android/app/build/outputs/apk/release/app-release.apk` and staged `web/public/love-board.apk`.

- [ ] **Step 1: Add a release-artifact verification script test**

The build script must exit nonzero when signing properties are absent, build `assembleRelease`, verify the APK with SDK `apksigner`, and copy it to the PWA public directory. Validate shell syntax before credentials exist:

Run: `bash -n love-board/android/scripts/build-release-apk.sh`

Expected before script creation: FAIL because the file does not exist.

- [ ] **Step 2: Generate the dedicated signing key outside Git**

Create `/home/parvez/.config/love-board/` with mode `700`; create a random signing password without printing it; generate a 4096-bit RSA, 10,000-day Android keystore; write `signing.properties` with mode `600`. Never echo credential values to tool output.

- [ ] **Step 3: Configure the release build**

Read the external properties only when present, define the `release` signing config, set `versionCode = 2`, set `versionName = "1.0.0"`, and keep release shrinking disabled for this small personal app. Do not add signing values to Gradle source.

- [ ] **Step 4: Create the build-and-stage script**

The script resolves repository-relative paths, exports JDK 17 and Android SDK paths, runs `./gradlew clean test assembleRelease`, verifies signatures with `/home/parvez/Android/Sdk/build-tools/36.0.0/apksigner verify --print-certs`, then copies the APK to `../web/public/love-board.apk`.

- [ ] **Step 5: Ignore generated artifacts and document rotation**

Add `love-board/web/public/love-board.apk` and all `*.jks`/`*.keystore` files to `.gitignore`. Document that the external keystore must be backed up securely because losing it prevents future in-place updates.

- [ ] **Step 6: Build, verify, and commit**

Run:

```bash
bash love-board/android/scripts/build-release-apk.sh
test -s love-board/web/public/love-board.apk
/home/parvez/Android/Sdk/build-tools/36.0.0/apksigner verify --print-certs love-board/web/public/love-board.apk
```

Commit source/config/docs only: `feat(android): build downloadable release widget`

---

### Task 5: Joint Deployment and Device Verification (Codex)

**Files:**
- No committed source changes unless a failing verification produces a regression test first.

**Interfaces:**
- Consumes: verified Worker, PWA, and signed APK artifacts.
- Produces: live Worker/PWA/APK and release-signed installation on the connected phone.

- [ ] **Step 1: Run all fresh verification**

```bash
cd love-board/worker && npm test && npm run typecheck && npx wrangler deploy --dry-run
cd ../web && npm test && VITE_API_BASE=https://love-board.126ahmedparvez.workers.dev npm run build
cd ../android && ./gradlew test assembleRelease
```

Expected: Worker 21+ tests pass, web 17+ tests pass, Android tests pass, and every build exits 0.

- [ ] **Step 2: Deploy Worker and matching Pages artifact**

Deploy Worker first with `npm run deploy`. Rebuild the PWA after staging `love-board.apk`, then publish `dist/` to Pages project `love-board-web` on branch `main`.

- [ ] **Step 3: Verify public artifacts**

Confirm the stable PWA and `/love-board.apk` both return HTTP 200, the live JS contains the Android download button, and unauthenticated Worker snapshot/device routes remain 401.

- [ ] **Step 4: Replace the connected debug installation**

Warn that the next action removes the old debug-signed app data, then uninstall `dev.loveboard.widget`, install the release APK, and confirm package version/signing certificate. The user adds and configures the widget once with invite link, exact board name, and notification permission.

- [ ] **Step 5: Verify live behavior**

Confirm the configured widget downloads a snapshot, tapping opens the clean PWA, a `doodle` push shows one notification only for the offline peer, and a `refresh` push queues work without posting a notification. Confirm leaving the PWA after a final stroke updates the drawer's own widget.

