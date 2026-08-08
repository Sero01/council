# Love Board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver a private, installable two-person live drawing PWA and an Android home-screen widget that displays its latest snapshot.

**Architecture:** A Vite/TypeScript PWA hosts the responsive toolbar and the existing `BoardClient`; a Cloudflare Durable Object owns authentication, synchronization, persistence, and snapshot bytes. A small Kotlin Android widget fetches the PNG contract independently and deep-links into the PWA.

**Tech Stack:** TypeScript, Vite, Vitest, DOM Canvas/WebSocket APIs, Cloudflare Workers/Durable Objects, Kotlin, Android App Widgets, WorkManager.

## Global Constraints

- The board is one fixed 1080×1350 portrait page.
- Tools are pen, eraser, text, color, brush size, undo, and guarded clear.
- Secrets originate in a URL fragment and must not enter the service-worker cache.
- The widget shows a recent snapshot; the PWA owns live interaction.
- Do not modify Council's root application or Claude's `love-board/web/src/board/` and `love-board/worker/` files.

---

### Task 1: PWA Session Boundary

**Files:**
- Create: `love-board/web/package.json`
- Create: `love-board/web/tsconfig.json`
- Create: `love-board/web/vite.config.ts`
- Create: `love-board/web/src/session.ts`
- Test: `love-board/web/src/session.test.ts`

**Interfaces:**
- Produces: `Session { boardId, secret, author, appUrl, apiBase }`, `readInvite(hash)`, `loadSession(storage)`, `saveSession(storage, session)`, and `clearSession(storage)`.

- [ ] **Step 1: Write failing session tests**

```ts
expect(readInvite("#/join/us-two?key=rose")).toEqual({ boardId: "us-two", secret: "rose" });
expect(readInvite("#/join/bad%2Fid?key=rose")).toBeNull();
```

- [ ] **Step 2: Run `npm test -- session.test.ts` and verify failure because `session.ts` is absent.**
- [ ] **Step 3: Implement strict board-ID parsing, fragment cleanup with `history.replaceState`, and JSON local-storage persistence.**
- [ ] **Step 4: Re-run the focused test and verify it passes.**
- [ ] **Step 5: Commit the session boundary.**

### Task 2: Installable Web Shell and Toolbar

**Files:**
- Create: `love-board/web/index.html`
- Create: `love-board/web/public/manifest.webmanifest`
- Create: `love-board/web/public/icon.svg`
- Create: `love-board/web/public/sw.js`
- Create: `love-board/web/src/main.ts`
- Create: `love-board/web/src/styles.css`
- Create: `love-board/web/src/toolbar.ts`
- Test: `love-board/web/src/toolbar.test.ts`

**Interfaces:**
- Consumes: `new BoardClient({ canvas, apiBase, boardId, secret, author, onStatus, onPeerCursor })` and its `setTool`, `setColor`, `setSize`, `undo`, `clear`, `destroy` methods.
- Produces: `mountToolbar(root, board)` returning a cleanup function; a standalone PWA whose service worker caches only named static assets.

- [ ] **Step 1: Write a failing toolbar test using a fake board and click pen, eraser, text, undo, and clear controls.**

```ts
mountToolbar(root, fakeBoard);
root.querySelector<HTMLButtonElement>('[data-tool="eraser"]')!.click();
expect(fakeBoard.setTool).toHaveBeenCalledWith("eraser");
```

- [ ] **Step 2: Run `npm test -- toolbar.test.ts` and verify the missing module failure.**
- [ ] **Step 3: Implement semantic touch controls, color swatches, size range, clear confirmation, and active-tool state.**
- [ ] **Step 4: Implement onboarding/session restoration and mount `BoardClient` inside a positioned canvas wrapper with a white canvas background.**
- [ ] **Step 5: Add manifest, SVG maskable icon, and a static-only service worker; run `npm test` and `npm run build`.**
- [ ] **Step 6: Commit the working PWA shell.**

### Task 3: Android Snapshot Client and Widget

**Files:**
- Create: `love-board/android/settings.gradle.kts`
- Create: `love-board/android/build.gradle.kts`
- Create: `love-board/android/app/build.gradle.kts`
- Create: `love-board/android/app/src/main/AndroidManifest.xml`
- Create: `love-board/android/app/src/main/java/dev/loveboard/widget/BoardPreferences.kt`
- Create: `love-board/android/app/src/main/java/dev/loveboard/widget/SnapshotClient.kt`
- Create: `love-board/android/app/src/main/java/dev/loveboard/widget/LoveBoardWidget.kt`
- Create: `love-board/android/app/src/main/java/dev/loveboard/widget/WidgetRefreshWorker.kt`
- Create: `love-board/android/app/src/main/java/dev/loveboard/widget/WidgetConfigActivity.kt`
- Create: `love-board/android/app/src/main/res/layout/widget.xml`
- Create: `love-board/android/app/src/main/res/layout/activity_widget_config.xml`
- Create: `love-board/android/app/src/main/res/xml/love_board_widget_info.xml`
- Create: `love-board/android/app/src/main/res/drawable/widget_background.xml`
- Create: `love-board/android/app/src/main/res/values/strings.xml`
- Create: `love-board/android/app/src/main/res/values/themes.xml`
- Test: `love-board/android/app/src/test/java/dev/loveboard/widget/SnapshotClientTest.kt`

**Interfaces:**
- Consumes: authenticated `GET /api/boards/:boardId/snapshot`, `ETag`, 304, and PWA deep link.
- Produces: `SnapshotClient.fetch(config, previousEtag): SnapshotResult` and a configurable Android widget with cached-image fallback.

- [ ] **Step 1: Write a MockWebServer test asserting bearer auth, `If-None-Match`, PNG persistence, and 304 behavior.**

```kotlin
server.enqueue(MockResponse().setResponseCode(304).addHeader("ETag", "v1"))
assertIs<SnapshotResult.NotModified>(client.fetch(config, "v1"))
assertEquals("Bearer rose", server.takeRequest().getHeader("Authorization"))
```

- [ ] **Step 2: Run `./gradlew test` when an Android SDK/JDK is available and verify the missing implementation failure.**
- [ ] **Step 3: Implement preferences and the HTTP client with timeouts, ETag revalidation, atomic cache-file replacement, and last-image fallback.**
- [ ] **Step 4: Implement configuration, widget rendering, tap-through `PendingIntent`, immediate refresh, and unique periodic WorkManager refresh.**
- [ ] **Step 5: Run Android unit tests/build when the toolchain is available; otherwise record the exact unavailable prerequisite.**
- [ ] **Step 6: Commit the Android widget module.**

### Task 4: Integration, Documentation, and Verification

**Files:**
- Create: `love-board/README.md`
- Modify only if required by integration failures: files owned within `love-board/web/` excluding `src/board/`, and `love-board/android/`.

**Interfaces:**
- Consumes: Worker routes, PWA build, Android configuration fields.
- Produces: reproducible local/deployment/install instructions and verified artifacts.

- [ ] **Step 1: Document Cloudflare deploy commands, PWA environment configuration, private invite creation, Android widget configuration, and security limitations.**
- [ ] **Step 2: Run `npm test` and `npm run build` in `love-board/web`.**
- [ ] **Step 3: Run Worker typecheck/tests using its package scripts, reporting any missing script or dependency precisely.**
- [ ] **Step 4: Run Android tests/build if Java and the Android SDK exist; otherwise validate the project file set and record that the native build remains environment-blocked.**
- [ ] **Step 5: Inspect `git diff --check`, `git status --short`, and the generated PWA bundle, then commit only Codex-owned files.**
