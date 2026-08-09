# FCM Widget Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver peer-only, near-live Love Board widget updates with rotating emoji notifications, clean board opening, and foreground/periodic fallbacks.

**Architecture:** The Durable Object stores authenticated device registrations and remembers the author of the latest persisted mutation. Once the matching PNG snapshot arrives, it sends a collapsed FCM HTTP v1 data message to every registered device except that author's. Android receives the message, shows one template from a shuffled notification deck, and schedules an expedited authenticated snapshot refresh; configuration, tap, and periodic refresh remain fallbacks.

**Tech Stack:** Cloudflare Workers/Durable Objects, TypeScript, Firebase Cloud Messaging HTTP v1, Android SDK 36, Kotlin 2.3, Firebase Messaging Android SDK, WorkManager, OkHttp, JUnit 4, Vitest.

## Global Constraints

- Claude owns `love-board/worker/` and any required `love-board/web/` changes; Codex owns `love-board/android/`.
- Notify only devices whose normalized registered author differs from the mutation author.
- Display one visible emoji notification per collapsed drawing burst; never include invite secrets or drawing content.
- Store Firebase service-account credentials only as encrypted Worker secrets; never commit them.
- Keep the clean-URL tap path, foreground refresh, and 15-minute WorkManager fallback.
- Preserve the fixed 1080×1350 board and the existing authenticated snapshot contract.

---

### Task 1: Worker Device Registry and Snapshot-Ordered Push (Claude)

**Files:**
- Create: `love-board/worker/src/fcm.ts`
- Create: `love-board/worker/src/fcm.test.ts`
- Modify: `love-board/worker/src/index.ts`
- Modify: `love-board/worker/src/board.ts`
- Modify: `love-board/worker/wrangler.toml`

**Interfaces:**
- Consumes: Bearer board secret; FCM service account from Worker secret `FCM_SERVICE_ACCOUNT`.
- Produces: `PUT /api/boards/:boardId/devices/:installationId` JSON `{ fid: string, author: string }`; `DELETE` at the same route; FCM data `{ type: "doodle", boardId: string, author: string }`.

- [ ] **Step 1: Write failing Worker tests**

Cover unauthorized registration, idempotent replacement by installation ID, case-insensitive peer exclusion, mutation-before-snapshot ordering, duplicate snapshot suppression, collapse key, and removal on FCM `UNREGISTERED`/404.

```ts
it("notifies only the other normalized author after the fresh snapshot", async () => {
  await register("phone-a", "fid-a", "Parvez");
  await register("phone-b", "fid-b", "Her");
  await commitStroke("Parvez");
  expect(sendPush).not.toHaveBeenCalled();
  await putSnapshot(PNG);
  expect(sendPush).toHaveBeenCalledOnce();
  expect(sendPush).toHaveBeenCalledWith("fid-b", {
    type: "doodle", boardId: BOARD_ID, author: "Parvez",
  }, BOARD_ID);
});
```

- [ ] **Step 2: Run the focused tests and verify RED**

Run: `cd love-board/worker && npm test -- src/fcm.test.ts`

Expected: FAIL because device routes, persistent registrations, and FCM dispatch do not exist.

- [ ] **Step 3: Implement the authenticated device registry**

Create a bounded SQLite `devices(installation_id PRIMARY KEY, fid UNIQUE, author, author_key, updated_at)` table. Validate installation IDs with `^[A-Za-z0-9_-]{16,128}$`, FIDs at 1–4096 characters, authors at 1–40 characters, and store `author_key = author.trim().toLocaleLowerCase()`.

- [ ] **Step 4: Implement snapshot-ordered dispatch**

Record `{ author, authorKey, revision }` on persisted stroke, undo, and clear. On the first later snapshot `PUT`, atomically mark that revision notified, then call FCM for registrations whose `author_key` differs. Use `ctx.waitUntil`; never fail the snapshot response because push failed.

- [ ] **Step 5: Implement FCM HTTP v1 authentication and delivery**

Parse the service account once, sign an RS256 OAuth assertion with WebCrypto, cache the short-lived access token, and POST to:

```text
https://fcm.googleapis.com/v1/projects/{projectId}/messages:send
```

Send a data-only high-priority Android message addressed with `message.fid` and `collapse_key = boardId`. Delete only definitively invalid FIDs; retain registrations on timeouts and 429/5xx.

- [ ] **Step 6: Run Worker verification and commit**

Run:

```bash
cd love-board/worker
npm test
npm run typecheck
npx wrangler deploy --dry-run
```

Expected: all tests pass, TypeScript exits 0, Wrangler bundles successfully.

Commit: `feat(worker): push peer doodle updates with FCM`

---

### Task 2: Clean Launch URLs and One-Time Widget Identity (Codex)

**Files:**
- Modify: `love-board/android/app/src/main/java/dev/loveboard/widget/BoardConfig.kt`
- Modify: `love-board/android/app/src/main/java/dev/loveboard/widget/BoardPreferences.kt`
- Modify: `love-board/android/app/src/main/java/dev/loveboard/widget/WidgetConfigActivity.kt`
- Modify: `love-board/android/app/src/main/res/layout/activity_widget_config.xml`
- Modify: `love-board/android/app/src/main/res/values/strings.xml`
- Modify: `love-board/android/app/src/test/java/dev/loveboard/widget/BoardConfigTest.kt`

**Interfaces:**
- Consumes: private invite URL and one-time display name.
- Produces: `BoardConfig.author`, fragment-free `BoardConfig.appUrl`, persistent random installation ID.

- [ ] **Step 1: Write failing URL and migration tests**

```kotlin
@Test fun `opens deployment path without private invite fragment`() {
    val config = BoardConfig.fromInvite(
        "https://love.example/app/#/join/us-two?key=rose", "https://api.example", "Parvez")
    assertEquals("https://love.example/app/", config?.appUrl)
    assertEquals("Parvez", config?.author)
}

@Test fun `sanitizes a legacy saved invite URL`() {
    assertEquals("https://love.example/app/", BoardConfig.cleanAppUrl(
        "https://love.example/app/#/join/us-two?key=rose"))
}
```

- [ ] **Step 2: Run the focused test and verify RED**

Run: `cd love-board/android && ./gradlew test --tests dev.loveboard.widget.BoardConfigTest`

Expected: compilation/test failure because the author overload and `cleanAppUrl` do not exist.

- [ ] **Step 3: Implement minimal config changes**

Add `author: String`, strip the fragment with `URI(scheme, authority, path, query, null)`, validate the author at 1–40 trimmed characters, and sanitize legacy `app` values on load. Generate one installation ID per app install with `SecureRandom`/UUID and keep it in app-private preferences.

- [ ] **Step 4: Add the one-time name field**

Add a display-name `EditText`, prefill it when reconfiguring, and pass it into `BoardConfig.fromInvite`. Never request a name when the widget is tapped.

- [ ] **Step 5: Run Android tests and commit**

Run: `cd love-board/android && ./gradlew test`

Expected: all unit tests pass.

Commit: `fix(android): persist widget identity and clean launch URL`

---

### Task 3: Android FCM Registration (Codex)

**Files:**
- Modify: `love-board/android/build.gradle.kts`
- Modify: `love-board/android/app/build.gradle.kts`
- Modify: `love-board/android/app/src/main/AndroidManifest.xml`
- Create: `love-board/android/app/google-services.json` from the Firebase Android app configuration
- Create: `love-board/android/app/src/main/java/dev/loveboard/widget/DeviceRegistrationClient.kt`
- Create: `love-board/android/app/src/main/java/dev/loveboard/widget/DeviceRegistrar.kt`
- Create: `love-board/android/app/src/test/java/dev/loveboard/widget/DeviceRegistrationClientTest.kt`

**Interfaces:**
- Consumes: `BoardConfig`, local installation ID, and `FirebaseInstallations.getInstance().id`.
- Produces: authenticated idempotent device registration matching Task 1's route.

- [ ] **Step 1: Provision Firebase configuration without committing secrets**

Create/reuse a Firebase project, enable Cloud Messaging API, register Android package `dev.loveboard.widget`, and place its non-secret client configuration at `app/google-services.json`. Create a dedicated service account for Worker send access; keep its JSON outside Git for later `wrangler secret put`.

- [ ] **Step 2: Write failing registration client tests**

```kotlin
@Test fun `puts FID and author at installation route`() {
    server.enqueue(MockResponse().setResponseCode(204))
    client.register(config(), "install_abc123456789", "firebase-installation-id")
    val request = server.takeRequest()
    assertEquals("PUT", request.method)
    assertEquals("/api/boards/us-two/devices/install_abc123456789", request.path)
    assertEquals("Bearer rose", request.getHeader("Authorization"))
    assertEquals(mapOf("fid" to "firebase-installation-id", "author" to "Parvez"), json(request.body))
}
```

- [ ] **Step 3: Run focused tests and verify RED**

Run: `cd love-board/android && ./gradlew test --tests dev.loveboard.widget.DeviceRegistrationClientTest`

Expected: FAIL because the client does not exist.

- [ ] **Step 4: Add Firebase dependencies and registration client**

Use the Firebase Android BoM, `firebase-installations`, `firebase-messaging`, and Google Services plugin. `DeviceRegistrationClient.register` performs a bounded OkHttp `PUT` and treats only 2xx as success. `DeviceRegistrar.register` obtains the FID asynchronously and calls the HTTP client off the main thread.

- [ ] **Step 5: Register on configuration and FID rotation**

After widget configuration saves, enable messaging auto-init, obtain the FID, and register it. Handle `FirebaseMessagingService.onRegistered(fid)` to reload configured widgets and replace the FID for the same local installation ID.

- [ ] **Step 6: Run tests/build and commit**

Run: `cd love-board/android && ./gradlew test assembleDebug`

Expected: all tests pass and the debug APK is created.

Commit: `feat(android): register widgets for FCM updates`

---

### Task 4: Rotating Notifications and Expedited Widget Refresh (Codex)

**Files:**
- Create: `love-board/android/app/src/main/java/dev/loveboard/widget/NotificationDeck.kt`
- Create: `love-board/android/app/src/main/java/dev/loveboard/widget/LoveBoardMessagingService.kt`
- Create: `love-board/android/app/src/main/java/dev/loveboard/widget/WidgetOpenActivity.kt`
- Modify: `love-board/android/app/src/main/java/dev/loveboard/widget/WidgetRefreshWorker.kt`
- Modify: `love-board/android/app/src/main/java/dev/loveboard/widget/LoveBoardWidget.kt`
- Modify: `love-board/android/app/src/main/java/dev/loveboard/widget/WidgetConfigActivity.kt`
- Modify: `love-board/android/app/src/main/AndroidManifest.xml`
- Modify: `love-board/android/app/src/main/res/values/strings.xml`
- Modify: `love-board/android/app/src/main/res/values/themes.xml`
- Create: `love-board/android/app/src/test/java/dev/loveboard/widget/NotificationDeckTest.kt`

**Interfaces:**
- Consumes: FCM data `{ type, boardId, author }`.
- Produces: visible notification, expedited refresh for matching board widgets, clean board launch.

- [ ] **Step 1: Write failing notification-deck tests**

Verify all eight templates appear once per deck, `{name}` substitution is escaped/plain text, and the first item after reshuffle differs from the previous cycle's last item.

```kotlin
@Test fun `uses every message before repeating`() {
    val deck = NotificationDeck(FakeStore(), Random(7))
    val messages = (1..8).map { deck.next("Her") }
    assertEquals(8, messages.toSet().size)
    assertNotEquals(messages.last(), deck.next("Her"))
}
```

- [ ] **Step 2: Run focused test and verify RED**

Run: `cd love-board/android && ./gradlew test --tests dev.loveboard.widget.NotificationDeckTest`

Expected: FAIL because `NotificationDeck` does not exist.

- [ ] **Step 3: Implement deck and notification channel**

Persist the remaining template indices and last index in app-private preferences. Create channel `love_board_doodles` with default importance, title `Love Board`, and one notification per board using a stable board-derived ID so collapsed bursts replace rather than spam.

- [ ] **Step 4: Implement FCM receive and expedited refresh**

Validate `type == "doodle"`, board ID pattern, and author length. Show the notification immediately and enqueue an expedited `WidgetRefreshWorker` for every configured widget whose board ID matches. Fall back to normal one-time work when expedited quota is exhausted.

- [ ] **Step 5: Implement clean tap and foreground-assisted refresh**

Point the widget PendingIntent at transparent `WidgetOpenActivity` with its widget ID. The activity enqueues the matching refresh, launches `BoardConfig.appUrl`, and finishes. Configuration also enqueues an immediate refresh after save.

- [ ] **Step 6: Request notification permission once**

Declare `POST_NOTIFICATIONS`; on Android 13+ request it during widget configuration after the user presses save. Denial must not block widget creation, FID registration, snapshot refresh, or board opening.

- [ ] **Step 7: Run full Android verification and commit**

Run:

```bash
cd love-board/android
./gradlew test assembleDebug
```

Expected: all tests pass and `app/build/outputs/apk/debug/app-debug.apk` exists.

Commit: `feat(android): refresh widgets from rotating FCM notifications`

---

### Task 5: Deploy, Install, and End-to-End Verification (Codex + Claude)

**Files:**
- Modify: `love-board/README.md`
- No source changes unless verification exposes a failing requirement; any fix begins with a failing regression test.

**Interfaces:**
- Consumes: committed Worker/web and Android implementations, Firebase client config, Firebase service account.
- Produces: deployed Worker/PWA and updated APK on the connected phone.

- [ ] **Step 1: Configure encrypted Worker credentials**

Set `FCM_SERVICE_ACCOUNT` with `npx wrangler secret put FCM_SERVICE_ACCOUNT`. Confirm `wrangler secret list` shows the binding name without printing its value.

- [ ] **Step 2: Run all fresh verification**

```bash
npm test
cd love-board/worker && npm test && npm run typecheck && npx wrangler deploy --dry-run
cd ../web && npm test && VITE_API_BASE=https://love-board.126ahmedparvez.workers.dev npm run build
cd ../android && ./gradlew test assembleDebug
```

Expected: every command exits 0 with zero failed tests.

- [ ] **Step 3: Deploy Worker and PWA once**

Deploy the Worker with `npm run deploy`; publish the web `dist/` to Cloudflare Pages project `love-board-web` on branch `main`. Verify the stable PWA returns HTTP 200 and unauthenticated snapshot/device endpoints reject access.

- [ ] **Step 4: Upgrade the connected phone**

Run `adb install -r app/build/outputs/apk/debug/app-debug.apk`, confirm package path, and reconfigure the existing widget once with the display name and notification permission. Preserve the board secret and cached snapshot.

- [ ] **Step 5: Verify the live behavior**

Confirm: tapping the widget opens without a name prompt; configuration obtains a PNG; a mutation from a differently named registered device produces exactly one emoji notification; notification tap opens the clean board; the widget image changes; drawing from the same author does not notify that phone.

- [ ] **Step 6: Update documentation and commit**

Document Firebase project setup, encrypted Worker secret configuration, Android notification permission, peer-only identity matching, and fallback behavior.

Commit: `docs: document FCM widget deployment`
