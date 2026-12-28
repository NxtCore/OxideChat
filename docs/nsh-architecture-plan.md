# NSH architecture plan

## Starting point

- `frontend/` contains the NSH apps and Solid web build. `legacy/` contains Nuxt plus shared types, helpers, CSS, and assets. `Dockerfile` defaults to `WEB=nuxt`. The NSH test image uses `WEB=solid`.
- `.github/workflows/e2e.yml` runs a dual `nuxt`/`solid` matrix against the real backend. The Nuxt leg can use a configured provider key. The Solid leg receives no provider key and uses the local stand-in. `.github/workflows/tests.yml` runs Rust checks, generated-type checks, and `bun test utils` in `legacy/`.
- `frontend/shell.tsx` and `frontend/lib/shell.ts` download signed interfaces from `/app/interface.json` and `/app/interface.nshpkg`. The updater now bounds the manifest to 64 KiB and packages to 50 MiB, applies timeouts, refuses redirects and cross-origin responses, omits credentials, checks streamed sizes, validates the manifest shape, and ignores stale generations. `verifyActive()` checks desktop packages. Android staging failures restore the previous connection. Intentional disconnect clears staged, trying, and current packages.
- `frontend/scripts/keys.mjs`, `interface.mjs`, and `external-path.mjs` require signing files outside the repository. `Dockerfile` signs with `--network=none`. The test workflow uses dedicated test credentials. The release workflow still lacks signing arguments.
- Native sessions are memory-only. `frontend/lib/native-dom.ts` deletes old persisted cookie records without reading them and enforces origin, path, expiry, `Secure`, and `HttpOnly` rules. `frontend/lib/page.ts` clears legacy cookie records, refuses redirects, and guards cookie writes by generation. Logout calls `clearSessionCredentials()`. Restart requires a fresh sign-in.
- `frontend/nsh.json` reduces webview hosts to none, filesystem access to data/cache directories, host calls to `shell.run`, and windows to normal. Audio, media session, notifications, share, speech, and status bar are disabled. Network hosts remain `*`, the feature list remains broad, and Android cleartext remains enabled.
- Native previews fail closed. `canRenderSandboxedHtml()` follows `realPage`. Native `HtmlIframe` renders an empty view. `CodePreview.tsx` opens on code and hides preview actions. `frontend/lib/image-src.ts` restricts schemes and limits native HTTP images to the server origin.
- Both `stores/index.ts` files invalidate pending requests and clear drafts, module caches, account stores and persisted workspace selection on account changes and logout. `legacy/utils/inflight.ts` supplies `sessionEpoch()`. Both frontends check the epoch when processing stream events and client-tool results, and cancel stale readers. Fetch calls in both streams lack `AbortSignal`.
- Vue, Pinia, Nuxt, linkedom, private NSH id lookup, polling observers, and duplicated frontend modules remain in the production graph.

### Remaining risks

- The review found **1,423 diagnostics across 180 files** when it included the app entry points. A follow-up check including new NSH tests reported 1,414 across 179 files. Pin the source list and compiler settings before comparing counts. `frontend/web/tsconfig.json` omits `main.ts`, tests, and broad shared-code entry coverage. `nsh package` performs no type-check.
- The interface manifest carries version, runtime, and SHA-256. A signed security floor, policy sequence, revocation list, and health-checked activation are absent. Build number 2 permits old interfaces and their bugs.
- Network and feature grants exceed the host's required capabilities. Non-cookie storage remains persistent and needs account scoping.
- The stream readers check session changes when data arrives. Pending requests still need immediate cancellation and consistent handling of late errors.
- Solid lacks real-provider e2e coverage. NSH accessibility, calendar, chart keyboard support, Android file sharing and OAuth return, real Windows, and macOS remain release gaps. Offline devices learn revocations only when they receive a newer signed policy.

## Target architecture

### Shared domain and adapters

Create `packages/domain/` as an ES-only package with no Vue, Pinia, Nuxt, NSH, linkedom, or DOM imports. Place generated DTOs under `src/generated/`, account scope and stores under `src/account/` and `src/stores/`, transport under `src/http/`, and chat, gateway, interactive UI, Markdown, and SVG modules under their respective `src/` directories. Generate DTOs through `src/tests/bindings.rs` and `cargo test generate_frontend_types`.

Add `frontend/adapters/solid/`, `frontend/adapters/nsh/`, and `legacy/adapters/nuxt/`. Adapters own DOM, reactivity, routing, transport, storage, measurement, files, and rendering. Old files temporarily re-export domain modules. Import-graph checks approve every deletion.

### Trust-root isolation and rollback floor

Create `packages/host/` for canonical update policy and conformance fixtures. The installed host owns the root public key, signed-policy verification, package staging and activation, credential mediation, and grants. Downloaded interfaces receive scoped transport, storage, and rendering handles.

Define `AccountScope` as canonical server origin, user ID, and runtime epoch. Use the full tuple for requests, streams and transient caches. Partition persistent drafts and credentials by origin and user ID so a reload can recover authorized state. Purge drafts on logout. The host attaches credentials only to the exact origin and keeps raw secrets out of interface-accessible storage and logs. Use Android Keystore, macOS Keychain, Windows credential protection, and Linux Secret Service for any refresh tokens or OAuth secrets introduced later.

Use separate roots for production and test. Each offline root signs release keys and security policy for its environment. Release keys sign packages and canonical manifests. Signed policy carries the package digest, minimum host and runtime versions, monotonic policy sequence, minimum interface version, revoked digests and key IDs, and required capabilities. The host persists the highest sequence and rejects lower sequences, revoked packages, incompatible runtimes, and candidates below the rollback floor.

Stage downloads atomically and preserve the last known-good package during failed updates. Mark activation known-good after boot and a health check. Restore the previous eligible package after failure. Intentional disconnect may keep its current package-clearing behavior. Cache signed policy for offline launches and use a host update for urgent revocation.

Split shell and interface manifests, remove wildcard network access and unused features, and scan packaged manifests in CI.

Preserve backend ownership of `BudgetLedger`, `src/utils/outbound.rs`, shared assignments, `AuditLog::write`, chat `RunningTurns`, gateway admission and logging, interactive-UI scope, and backend SVG sanitization.

## Implementation stages

### 1. Make broad checks executable

**Depends** — none.

**Files** — add `frontend/tsconfig.entries.json`, `frontend/tsconfig.nsh.json`, and `frontend/scripts/check-entries.mjs`. Update `frontend/web/tsconfig.json`, `legacy/tsconfig.json`, `.github/workflows/tests.yml`, and `.github/workflows/e2e.yml`.

**Tasks** — include `frontend/main.tsx`, `frontend/shell.tsx`, `frontend/web/main.ts`, every page, store, composable, and imported `legacy/` file. Record the baseline of 1,423 diagnostics in 180 files and classify DOM, NSH, Vue, missing-import, and duplication diagnostics. Inventory packaged capabilities and require the dual e2e matrix. Keep untrusted runs on the stand-in provider and run live-provider parity checks in a protected release job with a dedicated low-budget key.

**Gate and tests** — an intentional shared-file error and an omitted entry fail CI. All 180 review files have coverage or a recorded delta. Rust tests, legacy unit tests, both e2e legs, and `e2e/tests/request-audit.spec.ts` pass.

**Rollback** — revert the new checks and reports. Keep `WEB=nuxt` and the existing release artifacts.

### 2. Establish the host trust root

**Depends** — Stage 1 capability inventory.

**Files** — add `packages/host/` and `frontend/desktop/`. Update `frontend/lib/shell-core.ts`, `frontend/lib/shell.ts`, `frontend/shell.tsx`, `frontend/android/src/dev/oxidechat/Shell.java`, `frontend/scripts/interface.mjs`, `frontend/scripts/keys.mjs`, `frontend/scripts/external-path.mjs`, `frontend/nsh.json`, `Dockerfile`, and signing workflows.

**Tasks** — move pure updater decisions into `packages/host/`. Implement the signed policy, rollback floor, revocation, scoped credentials, and health-checked activation from the target architecture. Preserve bounded downloads, stale-generation checks, external signing paths, offline signing, memory-only sessions, and Android failure recovery.

**Gate and tests** — run shared fixtures for wrong keys, lower sequences, below-floor packages, revocation, incompatible runtimes, redirects, oversized and truncated downloads, mid-write interruption, stale generations, boot failure, and offline policy. Verify cross-account and cross-origin credential refusal, package-manifest grants, old-package compatibility, and memory-only cookie tests on Android and desktop.

**Rollback** — verify in shadow mode before enforcement on a new host channel. Retain the previous signed host and eligible interface. Use the existing paths, root key, `shell` record, and build number 2. Require fresh sign-in after memory-only session migration. Revoke a faulty package through signed policy.

### 3. Extract the shared domain

**Depends** — Stage 1 type gates and Stage 2 scope contracts.

**Files** — add `packages/domain/` and a root Bun workspace. Update `Dockerfile`, both frontend lockfiles, `src/tests/bindings.rs`, and generated-type CI. Migrate `frontend/utils/sanitizeSvg.ts`, `legacy/utils/sanitizeSvg.ts`, `legacy/utils/svgEdit.ts`, `frontend/composables/api/gatewayModels.ts`, `legacy/composables/api/gatewayModels.ts`, both gateway stores, `frontend/utils/interactiveUi/`, `legacy/utils/interactiveUi/`, `frontend/composables/useMarkdown.ts`, and `legacy/composables/useMarkdown.ts`.

**Tasks** — move SVG policy and pure edits, gateway mapping and invalidation, interactive-UI registry/parser/sandbox/state/export/prompt, and Markdown policy/render/cache into the package. Inject DOM, canvas, transport, translation, and rendering through adapters. Preserve fail-closed previews, image-source rules, interactive-UI markers and scope, and backend SVG sanitization.

**Gate and tests** — the ES-only package and migrated entries report zero errors. Old paths contain re-exports only. Run one malicious-input corpus across every adapter, real-backend gateway contracts, prompt freshness, generated-type checks, Markdown streaming tests, and both frontend builds.

**Rollback** — revert one consumer to its compatibility re-export. Keep the package and old implementation until import-graph approval. Never hand-edit generated DTOs.

### 4. Unify account reset and stream lifecycle

**Depends** — Stages 2 and 3.

**Files** — add `packages/domain/src/account/`, `packages/domain/src/stores/`, `packages/domain/src/http/`, and `packages/domain/src/chat/`. Update `legacy/utils/inflight.ts`, `frontend/stores/index.ts`, `legacy/stores/index.ts`, `frontend/composables/useChatStream.ts`, `legacy/composables/useChatStream.ts`, `frontend/lib/browser.ts`, `frontend/lib/page.ts`, `frontend/plugins/fetch.ts`, and `legacy/plugins/fetch.ts`.

**Tasks** — implement `createAppStores(scope, dependencies)` and key every cache by account scope. Preserve the existing full reset list, persisted-workspace clearing, draft rules, and credential clearing. Give each turn a `StreamController` keyed by scope, chat ID, and turn ID. Attach `AbortController` to fetch and reader operations. Check epoch before every mutation and in catch/finally paths. Cancel readers on reset and call the existing chat stop route once for server-side cancellation.

**Gate and tests** — delayed SSE cases cover first-byte abort, mid-stream abort, late `done`, errors after reset, two concurrent chats, subagents, retry, stop-route failure, account switching, server switching, logout, and restart. Require zero old-epoch mutations, zero duplicate stop calls, complete store resets, passing memory-only cookie tests, and a clean request audit on both web targets.

**Rollback** — abort new controllers and route a target through its previous facade. Retain old storage namespaces until verification completes. Keep the backend schema unchanged.

### 5. Replace emulation route by route

**Depends** — Stages 3 and 4.

**Files** — add `frontend/views/`, `frontend/adapters/solid/`, `frontend/adapters/nsh/`, and `legacy/adapters/nuxt/`. Update `frontend/ui/`, `frontend/web/vite.config.ts`, `frontend/web/replaced/`, `frontend/lib/vue.ts`, `frontend/lib/pinia.ts`, `frontend/lib/nuxt.tsx`, `frontend/lib/page.ts`, `frontend/lib/native-dom.ts`, and `frontend/lib/dom.ts`.

**Tasks** — migrate auth, chat, settings/developer, images, and share routes with direct Solid signals, routing, head, and transport. Use public NSH signals and `onLayout`, measure, and scroll events. Define explicit ports for storage, DOM, measurement, files, downloads, and OAuth. Remove private ids, `WeakMap` patching, polling observers, and linkedom as consumers migrate. Keep native previews code-only until an opaque-origin sandbox passes native tests.

**Gate and tests** — each migrated route has clean broad type-checking and passing semantic, accessibility, and e2e specs on Solid, legacy, and NSH. Production imports contain zero emulation modules. Solid dependencies exclude Vue, Pinia, Nuxt, and linkedom. Run adapter contracts, NSH tests, browser e2e, and native focus, keyboard, file, and OAuth checks.

**Rollback** — restore the route through `WEB=nuxt` or the previous signed interface. Retain old views until every required target passes. Keep unsupported previews disabled.

### 6. Enforce release gates and switch defaults

**Depends** — Stages 2 through 5.

**Files** — update `.github/workflows/tests.yml`, `.github/workflows/e2e.yml`, `.github/workflows/nsh-test-image.yml`, `.github/workflows/docker-build.yml`, `e2e/playwright.config.ts`, `e2e/scripts/start-frontend.mjs`, `Dockerfile`, `frontend/README.md`, and relevant `docs/agents/` files. Add `frontend/parity-baseline.json` with fixtures, viewports, metrics, thresholds, and exceptions.

**Tasks** — require the release matrix below on the exact release commit. Add interface signing arguments to the release workflow. Change `ARG WEB=nuxt` to `ARG WEB=solid` after every gate passes. Remove compatibility files after import-graph approval and a successful rollback drill.

**Gate and tests** — require zero broad diagnostics, passing security vectors, semantic and accessibility parity, clean request audits, approved screenshot comparisons, signed artifacts, SBOM, provenance, and cosign evidence. A missing required target blocks release.

**Rollback** — deploy the previous tagged digest with `WEB=nuxt` and the previous eligible host/interface. Revoke a faulty interface through signed policy.

## Release matrix

- **Domain** — ES-only type-check, unit tests, generated DTOs, malicious-input vectors, gateway contracts, and import scans.
- **Solid and legacy** — full Playwright suites on shared fixtures, real-provider coverage for both legs, CSP checks, accessibility, request audit, and parity baselines.
- **NSH** — packaging plus broad explicit-entry `tsc`, all `nsh test` suites, signed policy verification, packaged-grant scans, and accessibility/parity specs.
- **Android** — API 36 emulator or device, Keystore and memory-session tests, lifecycle and stream cancellation, updater recovery, file sharing, OAuth return, grants, and parity specs.
- **Desktop** — real Linux, Windows, and macOS runners covering OS credential storage, updater rollback and revocation, focus, files, OAuth, and parity specs. Wine-only Windows and untested macOS remain blockers.
