# NSH architecture plan

## Starting point

- `frontend/` contains the NSH apps and Solid web build. `legacy/` contains Nuxt plus shared types, helpers, CSS, and assets. Docker, including release images, defaults to `WEB=solid`. The legacy build remains available through `WEB=nuxt`, but the Nuxt app is frozen: features and fixes only go to `frontend/`. One server delivers one frontend: the interface a server ships is the only frontend its apps run.
- All dev and interface build commands run through Bun; the NSH CLI is still required for packaging, signing and native targets. All native packaging needs a Rust toolchain (the host crate compiles into every app). iOS requires Xcode and the Rust target for the device or simulator. Android additionally needs the Android SDK, the NDK 29.0.14206865 (tested) and the Rust targets `aarch64-linux-android`, `armv7-linux-androideabi` and `x86_64-linux-android`. Android packaging explicitly retains the `INTERNET` permission.
- `.github/workflows/e2e.yml` runs a dual `nuxt`/`solid` matrix against the real backend. The Nuxt leg can use a configured provider key. The Solid leg receives no provider key and uses the local stand-in. `.github/workflows/tests.yml` runs Rust checks including the standalone host crate (`cargo test --locked --manifest-path frontend/host/Cargo.toml`), generated-type checks, `bun test utils` in `legacy/`, all `frontend/tests/*.test.ts` importing `bun:test`, all `frontend/tests/*.test.ts` importing `nsh/test` via `nsh test`, the frontend entry type checks (`bun run check:entries`, blocking) and the advisory full-graph report (`bun run check:entries:report`, uploaded as an artifact).
- The Rust host in `frontend/host/src/` (standalone crate `oxide-host` with its own workspace and lockfile) compiles into the installed app. `updates.rs` owns package staging, activation, rollback, the connection record and the fallback package; `updates/policy.rs` validates manifests, origins and digests and compiles the host policy from `nsh.json` with a hardcoded minimum build of 3 (`DEFAULT_MINIMUM_BUILD`, not parsed from `nsh.json`); `updates/net.rs` downloads the manifest and package with bounded sizes (64 KiB manifest, 50 MiB package), a limit on how long a download may stall and no redirects; `updates/store.rs` keeps the packages, snapshots and the fallback package file; `files.rs` holds the bounded reads and atomic writes that updates and storage share; `storage.rs` provides origin-scoped persistent storage with revision-checked writes; `transport.rs` mediates all HTTP requests with per-origin cookie jars, epoch checks, header sanitizing and redirect refusal. Package verification uses signed package trust (root keys from `nsh.json`'s `updater.packages.roots` in a `TrustStore`), not a signed policy; there is no automatic revocation feed.
- `frontend/lib/shell-core.ts` defines the shared updater protocol types. `frontend/lib/shell.ts` is the TS face of the host's `Updates` module with a development fallback when the native module is absent. `frontend/lib/host-storage.ts` wraps the host's `ScopedStorage` as a `SyncStorage`. `frontend/lib/host-transport.ts` wraps the host's `Transport` as a `fetch` replacement with a test mock.
- Both the shipped shell and the signed UI are locked down during staging; the dev `nsh.json` is unchanged. Both use `scripts/interface-config.mjs` to strip network hosts, filesystem access and webview hosts. `scripts/package-native.mjs` retains Android’s `INTERNET` permission for Rust. `scripts/staging.mjs` stages the entry file; `scripts/interface.mjs` publishes with `--build 3` so a rolled-back server can serve its older interface. Packages from before the host mediated transport and storage (direct-access packages) are not supported. Because NSH rejects a duplicate build while the same CURRENT package remains, installing a different signed UI at the same build 3 backs up the current package as a private, verified, same-origin `fallback.nshpkg`; if the new UI fails to launch, the shipped shell restores it once (verify returns `restored`). A bad digest is not automatically retried.
- `frontend/scripts/keys.mjs`, `interface.mjs`, and `external-path.mjs` require signing files outside the repository. `Dockerfile` signs with `--network=none`. The test workflow uses dedicated test credentials. The release workflow signs the interface once in a job of its own and verifies it against the root in `nsh.json`; the image builds take the result and never see the key.
- Native sessions are memory-only. The host transport keeps cookies in per-origin in-memory jars; `clear()` bumps the epoch and drops all pending requests. A runtime restart (desktop `Application.restart()`) clears the session and requires a fresh sign-in. Android reloads in process through `shell.run`. iOS activates the package on the next launch.
- `frontend/nsh.json` (the dev config, unchanged by staging) keeps broad grants: network hosts `*`, filesystem access to data/cache directories, host calls to `shell.run`, windows normal. Both the shipped shell (`scripts/package-native.mjs`) and the signed UI (`scripts/interface-config.mjs`) strip network hosts, filesystem access and webview hosts from a staged copy of `nsh.json`. Audio, media session, notifications, share, speech, and status bar are disabled. Android cleartext remains enabled in the dev config.
- Native previews fail closed. `canRenderSandboxedHtml()` follows `realPage`. Native `HtmlIframe` renders an empty view. `CodePreview.tsx` opens on code and hides preview actions. `frontend/lib/image-src.ts` restricts schemes and limits native HTTP images to the server origin.
- Both `stores/index.ts` files invalidate pending requests and clear drafts, module caches, account stores and persisted workspace selection on account changes and logout. `legacy/utils/inflight.ts` supplies `sessionEpoch()`. Both frontends check the epoch when processing stream events and client-tool results, and cancel stale readers. Fetch calls in both streams carry an `AbortSignal` that ends with the session.
- Vue, Pinia, Nuxt, linkedom, private NSH id lookup, polling observers, and duplicated frontend modules remain in the production graph.

### Remaining risks

- Entry type checks (`check:entries`) cover `main.tsx`, `shell.tsx` and `web/main.ts` and fail on their diagnostics. The full imported graph is advisory only (`check:entries:report`); `--strict` makes it blocking but CI does not use it yet. `nsh package` performs no type-check. Diagnostics in the imported graph beyond the entries are not yet zero.
- The interface manifest carries version, runtime, and SHA-256. A signed security floor, policy sequence, revocation list, and health-checked activation are absent. The host enforces a hardcoded minimum build of 3 (`DEFAULT_MINIMUM_BUILD` in `policy.rs`, not parsed from `nsh.json`); every interface of build 3 stays valid, with its bugs. Raise the floor when one of them has a security hole. Package verification uses signed package trust (root keys in a `TrustStore`), not a signed policy; there is no automatic revocation feed.
- The host scopes persistent storage by server origin, not by user account within a server. Full account isolation is not verified. The dev `nsh.json` keeps broad network and feature grants; both the shipped shell and the signed UI strip network, filesystem and webview access during staging, but the dev config itself is unchanged.
- A stream ends with its session, but late errors of requests other than streams are only discarded, not cancelled.
- Solid lacks real-provider e2e coverage. NSH accessibility, calendar, chart keyboard support, Android file sharing and OAuth return, real Windows, and macOS remain release gaps. Remote revocation of signed interfaces is not implemented. OS credential storage (Android Keystore, macOS Keychain, Windows credential protection, Linux Secret Service) is not yet used.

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

**Files** — `frontend/tsconfig.nsh-main.json`, `frontend/tsconfig.nsh-shell.json`, `frontend/tsconfig.solid.json` and `frontend/scripts/check-entries.mjs` exist. Update `frontend/web/tsconfig.json`, `legacy/tsconfig.json`, `.github/workflows/tests.yml`, and `.github/workflows/e2e.yml`.

**Tasks** — include `frontend/main.tsx`, `frontend/shell.tsx`, `frontend/web/main.ts`, every page, store, composable, and imported `legacy/` file. Record the baseline of 1,423 diagnostics in 180 files and classify DOM, NSH, Vue, missing-import, and duplication diagnostics. Inventory packaged capabilities and require the dual e2e matrix. Keep untrusted runs on the stand-in provider and run live-provider parity checks in a protected release job with a dedicated low-budget key.

**Gate and tests** — an intentional shared-file error and an omitted entry fail CI. All 180 review files have coverage or a recorded delta. Rust tests, legacy unit tests, both e2e legs, and `e2e/tests/request-audit.spec.ts` pass.

**Rollback** — revert the new checks and reports. Use `WEB=nuxt` for rollback.

### 2. Establish the host trust root

**Depends** — Stage 1 capability inventory.

**Files** — add `packages/host/` and `frontend/desktop/`. Update `frontend/lib/shell-core.ts`, `frontend/lib/shell.ts`, `frontend/shell.tsx`, `frontend/android/src/app/nxtcore/oxidechat/Shell.java`, `frontend/scripts/interface.mjs`, `frontend/scripts/keys.mjs`, `frontend/scripts/external-path.mjs`, `frontend/nsh.json`, `Dockerfile`, and signing workflows.

**Tasks** — move pure updater decisions into `packages/host/`. Implement the signed policy, rollback floor, revocation, scoped credentials, and health-checked activation from the target architecture. Preserve bounded downloads, stale-generation checks, external signing paths, offline signing, memory-only sessions, and Android failure recovery.

**Gate and tests** — run shared fixtures for wrong keys, lower sequences, below-floor packages, revocation, incompatible runtimes, redirects, oversized and truncated downloads, mid-write interruption, stale generations, boot failure, and offline policy. Verify cross-account and cross-origin credential refusal, package-manifest grants, old-package compatibility, and memory-only cookie tests on Android and desktop.

**Rollback** — verify in shadow mode before enforcement on a new host channel. Retain the previous signed host and eligible interface. Use the existing paths, root key, `shell` record, and build number 3. Require fresh sign-in after memory-only session migration. Revoke a faulty package through signed policy.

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

### 6. Enforce release gates

**Depends** — Stages 2 through 5.

**Files** — update `.github/workflows/tests.yml`, `.github/workflows/e2e.yml`, `.github/workflows/docker-build.yml`, `e2e/playwright.config.ts`, `e2e/scripts/start-frontend.mjs`, `Dockerfile`, `frontend/README.md`, and relevant `docs/agents/` files. Add `frontend/parity-baseline.json` with fixtures, viewports, metrics, thresholds, and exceptions.

**Tasks** — require the release matrix below on the exact release commit. The default is already SolidJS. Keep the signing job and the checks against each served package. Remove compatibility files after import-graph approval and a successful rollback drill.

**Gate and tests** — require zero broad diagnostics, passing security vectors, semantic and accessibility parity, clean request audits, approved screenshot comparisons, signed artifacts, SBOM, provenance, and cosign evidence. A missing required target blocks release.

**Rollback** — deploy the previous tagged digest with `WEB=nuxt` and the previous eligible host/interface. Revoke a faulty interface through signed policy.

## Release matrix

- **Domain** — ES-only type-check, unit tests, generated DTOs, malicious-input vectors, gateway contracts, and import scans.
- **Solid and legacy** — full Playwright suites on shared fixtures, real-provider coverage for both legs, CSP checks, accessibility, request audit, and parity baselines.
- **NSH** — packaging plus broad explicit-entry `tsc`, all `nsh test` suites, signed policy verification, packaged-grant scans, and accessibility/parity specs.
- **Android** — API 36 emulator or device, Keystore and memory-session tests, lifecycle and stream cancellation, updater recovery, file sharing, OAuth return, grants, and parity specs.
- **iOS** — package the simulator and device targets, test the simulator launch and validate a signed IPA on a device through connect, relaunch, update, rollback and disconnect. Review downloaded interfaces before store submission.
- **Desktop** — real Linux, Windows, and macOS runners covering OS credential storage, updater rollback and revocation, focus, files, OAuth, and parity specs. Wine-only Windows and untested macOS remain blockers.
