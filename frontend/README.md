# OxideChat on NSH and SolidJS

This directory contains the [NSH](https://nsh.dev) apps and the SolidJS web build. The Nuxt application in `../legacy` is frozen and only kept as a fallback build, but the types, utilities, CSS, public assets and provider icons there are still used here. Images serve the SolidJS build by default. Tagged releases carry a signed interface for installed apps. One server delivers one frontend: the interface a server ships is the only frontend its apps run, and servers on other versions bring their own.

## Run it

Needs the NSH CLI in the version that `scripts/install-nsh.sh` installs, Bun, and the web app's dependencies (`bun install` in `../legacy`, for its provider icons). All dev and interface build commands run through Bun; the NSH CLI is still required for packaging, signing and the native targets.

```bash
bun install
```

With hot reload:

```bash
bun run dev --port=5174
```

It answers to `localhost`, IP addresses and `*.local`, so it can stand behind the same reverse proxy as Nuxt. Without one, set `API` to the backend's address (default `http://127.0.0.1:3000`). That can also be the `https` address of the proxy; Node must trust its certificate (`NODE_EXTRA_CA_CERTS`). NSH itself runs on the next port, here 5175, which has no API and no icons. For a phone in the same network, add `--host=0.0.0.0` and enter this computer's address with port 5174 in the app. The dev server blocks `.env` files, `keys/` directories, `*.secret`/`*.key`/`*.pem`/`*.crt`/`*.p12`/`*.pfx`/`*.mobileprovision` files and `nsh.json` from being served, and no longer strips the `Secure` attribute from proxied cookies: serve over HTTPS (or loopback HTTP) so session cookies survive. Binding to `0.0.0.0` prints a warning, because plain HTTP on a network interface lets browsers drop `Secure` cookies.

The packaged web app:

```bash
bun run build
```

```bash
API=http://127.0.0.1:3000 PORT=3200 node scripts/serve.mjs
```

### In the browser, with SolidJS

The default browser build renders the NSH pages with SolidJS, native DOM elements and Tailwind 4. It needs no WebAssembly. To build the legacy image, use `docker build --build-arg WEB=nuxt .` from the repository root.

```bash
bun run web --port=5174 --host=0.0.0.0
```

`API` works as above. `bun run web:build` writes `.output/web`, static files that nginx serves in the Docker image by the rules of `web/nginx.conf`; `bun run web:preview` serves them for a look, on `PORT`. `bun run web:check` checks the types of `web/` and runs its tests.

`nsh package` does not type-check these files; `bun run check:entries` does. The self-checks run as in CI:

```bash
nsh test $(grep -l "from 'nsh/test'" $(git ls-files 'tests/*.test.ts'))
```

```bash
bun test $(grep -l "from 'bun:test'" $(git ls-files 'tests/*.test.ts'))
```

## The apps

The installed app contains a connect screen (`shell.tsx`) and a Rust host. The server supplies the signed frontend. A server update or rollback can change the frontend without an app store update as long as the installed host supports its runtime and features.

- The host fetches `/app/interface.json` and `/app/interface.nshpkg` from the selected origin. It checks the download against the manifest and verifies the signature, app ID, build and runtime requirements before staging it.
- At startup the app checks for a different interface and applies it automatically unless it failed a previous trial. While running, the app checks every ten minutes and asks before switching.
- All compatible interfaces use build 3. NSH would discard a different package at the same build if the current one stayed in place. The host keeps the verified previous package in a private fallback file during the trial. If launch fails, the connect screen restores a valid fallback for that server once. Without one it offers to reconnect.
- Use "Change server" on the loading screen, on the login page or in the user menu. You can switch while an update is downloading. The host keeps the connection record in `host/connection.json` under the app data directory. It clears the session and active packages on disconnect.

Keep the two server paths, signing root and native module API compatible with installed apps. The minimum interface build is set by `DEFAULT_MINIMUM_BUILD` in `host/src/updates/policy.rs`.

### Signing keys, once

```bash
NSH_KEYS_DIR="$HOME/.oxidechat-signing/nsh" bun run keys
```

The directory must be outside the repository (the script refuses in-repo paths, empty paths, and directories that already hold signing files). It writes `root.*` and `release.*` there and the public root key into `nsh.json`, which you commit. Keep `root.secret` offline: whoever has it can ship code to every app. Losing it means a new app for everyone. The release key signs the interfaces. To rotate, use a new empty directory and rebuild every app.

### The interface

For a server that runs from this checkout, before `bun run dev` or `bun run build` in `../legacy`, which serves it from `public/app/`:

```bash
NSH_RELEASE_KEY_FILE="$HOME/.oxidechat-signing/nsh/release.secret" NSH_RELEASE_CERT_FILE="$HOME/.oxidechat-signing/nsh/release.cert" bun run interface
```

Both variables must name files outside the repository; the script refuses in-repo or missing paths.

For the Docker image, from the root of the repository. Without the two arguments the image has no interface, and the apps cannot connect to it:

```bash
docker build --secret id=nsh_release_key,src="$HOME/.oxidechat-signing/nsh/release.secret" --build-arg NSH_RELEASE_CERT="$(cat "$HOME/.oxidechat-signing/nsh/release.cert")" -t oxidechat .
```

An image that someone builds with other keys does not work with your apps. The signing step runs with `--network=none`: NSH is downloaded in a separate earlier step only when a certificate is given, and nothing is fetched during signing.

Releases (`.github/workflows/docker-build.yml`) sign the interface once, check it against the root in `nsh.json` and put the same file into the images of all platforms. They read the variable `NSH_RELEASE_CERT` and the secret `NSH_RELEASE_KEY`. Keep both in the GitHub environment `release` and restrict it to `v*` tags, so that no other workflow or branch can read the key. Remove repository-wide copies after provisioning the environment from your signing files. A tag build fails if either credential is missing. A manual run on a branch skips signing and offers a choice of browser build. `/app/interface.json` carries the release version; other builds say what `nsh.json` says, unless Docker gets the build argument `APP_VERSION`.

Before tagging a digest, the workflow runs `scripts/smoke-image.sh` against an isolated PostgreSQL container. It checks startup, HTTP health, CSP, browser content, the two interface paths and clean shutdown. For releases it compares both served files with the verified signing artifact. To repeat the checks locally from the repository root, run `scripts/smoke-image.sh IMAGE solid` for a browser-only image or `scripts/smoke-image.sh IMAGE solid VERSION` for a signed image. Use the manifest version for `VERSION`.

### Building the apps

Results are in `.nsh/out/`. Rebuild the app for changes to NSH, native permissions, launcher icons or the connect screen. Updating the server interface alone leaves the installed icon unchanged.

| App | Command | Needs |
| --- | --- | --- |
| Android | `bun run app:android` | Android SDK (API 36), `ANDROID_HOME`, a JDK. Add `--abi x86_64` for an emulator on an Intel or AMD computer |
| iOS simulator | `bun run app:ios:simulator --run` | Full Xcode with an iPhone simulator and the matching simulator Rust target |
| iOS device | `bun run app:ios` | Full Xcode, `aarch64-apple-ios` and signing credentials for installation |
| Linux | `bun run app:linux` | Ubuntu 24.04 or newer |
| Windows | `bun run app:windows` | Windows; Inno Setup for an installer |
| macOS | `bun run app:macos` | A Mac with macOS 14 or newer; signed for this Mac only |

The Rust host in `host/` compiles into every installed app, so all native packaging needs a Rust toolchain. Android additionally needs the Android SDK, the NDK 29.0.14206865 (the tested version) and the Rust targets `aarch64-linux-android`, `armv7-linux-androideabi` and `x86_64-linux-android`. These are packaging-time requirements only: the server image and the browser build do not need them. Android packaging explicitly retains the `INTERNET` permission.

Raise the NSH version in `scripts/install-nsh.sh` only after the apps with that version are out: an older app tells its user to update.

To work on the interface itself without the connect screen, set `url` in `server.json` and run `nsh run main.tsx --target linux`.

### Building the apps in CI

A release tag builds only the server image. To build apps, an administrator of the repository opens Actions, Apps, Run workflow and chooses:

- **Use workflow from**: the `v*` tag to build. Only a tag gives a signed Android app; tags before `v0.9.1` do not have this workflow.
- **App version**: optional. Without it the apps carry the version of the tag, or on a branch the one in `nsh.json`.
- The platforms: Android, Linux x64 and arm64, Windows x64 and arm64, iOS.

The same from a terminal:

```bash
gh workflow run apps.yml --ref v0.9.1 -f android=true -f windows_x64=true
```

The results are artifacts of the run, and its summary page lists the SHA-256 checksum of every file. GitHub packs each artifact into a zip; the checksums are those of the files inside. Linux gives a `.deb` and a `.tar.gz`, Windows a `.zip` and, if the runner has Inno Setup, an installer. The Windows files are not signed, so SmartScreen warns about an unknown publisher.

### Android signing

The Apps workflow builds APK and AAB files on native packaging PRs and on manual runs with Android chosen. PRs and runs on a branch produce only `android-debug`. On a run for a `v*` tag, a separate job in the protected `release` environment signs the files, verifies both certificates and saves `OxideChat-Android` for 14 days. The artifact contains `OxideChat.apk` for direct installation, `OxideChat.aab` for Play Console and `SHA256SUMS`. Publishing to a store or GitHub Releases is a separate step.

| Purpose | GitHub environment secrets | Environment variables |
| --- | --- | --- |
| Direct APK signing | `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` | `ANDROID_KEY_ALIAS`, `ANDROID_CERT_SHA256` |
| Play bundle upload | `ANDROID_UPLOAD_KEYSTORE_BASE64`, `ANDROID_UPLOAD_KEYSTORE_PASSWORD` | `ANDROID_UPLOAD_KEY_ALIAS`, `ANDROID_UPLOAD_CERT_SHA256` |

Use separate PKCS12 keystores encoded as single-line Base64, with the same password for each key and its own keystore. Certificate fingerprints are lowercase SHA-256 hex of the DER certificate without separators. Back up the signing material offline. Keep the APK key for the life of the app. To let Play and direct installs update each other, supply the existing APK signing key when enrolling in [Play App Signing](https://developer.android.com/studio/publish/app-signing) and register the separate upload certificate. The NSH server interface has its own signing root.

The Android application ID and iOS bundle ID are both `app.nxtcore.oxidechat`. The NSH host and server certificate must use this same ID. The app version of the run sets the Android version name. Increase `build` in `nsh.json` before each new native upload to Play. This is both the Android version code and the shipped NSH build. Coordinate any increase with the server interface build, which must stay higher. A server-only change needs no new Play upload.

### iOS devices and simulators

On Apple silicon, install the iOS SDK and a simulator in Xcode. From this directory run

```bash
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
bun run app:ios:simulator --run
```

On an Intel Mac use `x86_64-apple-ios` for the simulator. The Apps workflow packages the simulator and unsigned device builds with Xcode 27 and checks that the simulator process stays running after launch. It does not build iOS on pull requests, so start it by hand when the native shell, host or packaging inputs changed. The `OxideChat-simulator` artifact contains the simulator app.

An unsigned device build cannot be installed. For a registered device, use a signing identity in your Mac’s keychain and a matching provisioning profile for `app.nxtcore.oxidechat`. Keep the profile outside the checkout. For example, with `IOS_SIGN_IDENTITY` and `IOS_PROFILE` set locally, run

```bash
bun run app:ios --sign "$IOS_SIGN_IDENTITY" --profile "$IOS_PROFILE"
```

The [NSH packager](https://nsh.dev/docs/packaging/#ios-devices) writes the signed IPA under `.nsh/out/ios/`. Install it using Xcode’s Devices and Simulators window. Simulator output goes to `.nsh/out/ios-simulator/`. Your Apple signing identity signs the app bundle separately from the server interface. Keep the shell ID and build in `nsh.json` aligned with the Rust host. NSH requires the server package build (currently 3) to exceed the shipped shell build (currently 1).

Connect to an HTTPS server serving an interface whose release certificate chains to the app’s trusted root. After connecting, switching servers, updating or restoring a package, close OxideChat in the app switcher and reopen it. The next launch loads the selected interface. Validate sign-in, a streamed reply and changing servers on a real device before distributing. Treat this as a device testing path. The app downloads executable interfaces, which requires review against [Apple’s App Review Guideline 2.5.2](https://developer.apple.com/app-store/review/guidelines/#software-requirements) before a store submission.

### Instance icons

The sidebar, empty chat and browser favicon use the administrator's icon from `/api/v1/base`. The installed shell can connect to many servers and gets its launcher icon when [NSH packages the app](https://nsh.dev/docs/packaging/#icons).

Android and Windows use the same transparent SVG. Android draws [adaptive icon layers over black](https://raw.githubusercontent.com/aosp-mirror/platform_frameworks_base/master/graphics/java/android/graphics/drawable/AdaptiveIconDrawable.java), so the Android build uses a single image. A [launcher can still add a background](https://android.googlesource.com/platform/frameworks/libs/systemui/+/refs/heads/main/iconloaderlib/src/com/android/launcher3/icons/BaseIconFactory.java).

For per-instance branding, the recommended extension is an opt-in shortcut for each saved server. The shortcut would use a local copy of the icon and open that specific server. Android supports [user-approved pinned shortcuts](https://developer.android.com/develop/ui/compose/system/shortcuts/creating-shortcuts) with [bitmap icons](https://developer.android.com/reference/android/content/pm/ShortcutInfo.Builder#setIcon(android.graphics.drawable.Icon)). Windows supports [custom shortcut icons](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nf-shobjidl_core-ishelllinkw-seticonlocation) and Linux supports an [icon path in a desktop entry](https://specifications.freedesktop.org/desktop-entry/latest-single/). macOS can [change the Dock icon while running](https://developer.apple.com/documentation/appkit/nsapplication/applicationiconimage). iOS [alternate icons](https://developer.apple.com/documentation/xcode/configuring-your-app-to-use-alternate-app-icons) must ship with the app.

## Security

- **The sign-in is kept in the system's keychain:** Keychain on macOS and iOS, Android Keystore, Windows Credential Manager, or the Secret Service on Linux (GNOME Keyring, KDE Wallet). It lasts as long as the server's session cookie, belongs to one server, and never reaches the interface's code. Logout, "Change server" and a session the server no longer knows remove it. Without a keychain, or when it stays locked, the sign-in ends with the app. A Mac app you build yourself has a new signature after each build, so macOS asks once whether it may read the saved sign-in.
- **Updates keep you signed in.** Desktop updates restart the process with `Application.restart()`. Android uses `shell.run` to reload inside the existing process. iOS loads the update at the next launch. Opening the app removes cookie records saved by earlier versions.
- **Logout clears private data.** Logout, "Change server" and signing in as somebody else without a restart clear cached user data, workspace selection and chat drafts. If the device cannot save those deletions, the app warns you and keeps the changes pending. Server changes and automatic restarts wait until the app can save the deletions. Check the available storage and retry before closing the app. Regular draft text stays on the device unencrypted under a key that includes the user ID. The same user can recover it after a restart or session expiry. Temporary draft text stays in memory and is lost on restart. A failed send restores the original draft only while its replacement is untouched.
- **Previews and images.** Solid renders code previews in an iframe with `sandbox="allow-scripts"` and an opaque origin. NSH targets show source code only. Native images accept image data, blob URLs and HTTP(S) sources on the selected server origin.
- **Local MCP requests** accept HTTP(S) URLs on `localhost`, `127.0.0.1`, `*.localhost` and `*.local`. They omit cookies and refuse redirects. The server chooses the address, the tool and its arguments, and a native app has no CORS that lets a local service refuse. So the user allows each local origin once per server and device (`lib/local-access.ts`), and the host drops headers such as `Origin` that would let a server pose as a local page.
- **Links** open outside the app only with `https`, `http`, `mailto` or `tel` (`openUrl` in `nsh.json`).
- **Updates** omit cookies, reject redirects, enforce the server origin and limit downloads to 64 KiB for the manifest and 50 MiB for the package. A download may take up to 15 minutes, but not stall for 30 seconds. The package checksum must match the manifest. Startup verification (`verifyActive()`) must succeed before the app uses the saved connection. A verified rollback retains the failed digest so the app can skip that update.
- **Signing files stay outside the repository.** Use a fresh directory for key generation. For signing, supply the existing release key and certificate through the paths listed above.
- **CI tests Nuxt and Solid.** Solid uses the stand-in provider. Build test apps with a separate test root that trusts the test certificate. A production root must never certify a test signing key.
- **CI type checks have two levels.** `bun run check:entries` type-checks each entry source (`main.tsx`, `shell.tsx`, `web/main.ts`) and fails on its diagnostics. `bun run check:entries:report` walks the full imported graph and prints diagnostics as an advisory report; `bun run check:entries --strict` makes the full graph blocking. The advisory report is uploaded as a CI artifact.
- **Not verified:** production readiness, full account isolation across servers, real Windows and macOS, remote revocation of signed interfaces, and the saved sign-in on Android and iOS. The host enforces origin scoping for storage and transport, but these controls are not validated on every platform.

## How it is built

- `host/` is the Rust host that compiles into the installed app. `host/src/updates.rs` owns package staging, activation, rollback, the connection record and the fallback package; `host/src/updates/policy.rs` validates manifests, origins and digests and compiles the host policy from `nsh.json` with a hardcoded minimum build of 3 (`DEFAULT_MINIMUM_BUILD`, not parsed from `nsh.json`); `host/src/updates/net.rs` downloads the manifest and package with bounded sizes, a limit on how long a download may stall and no redirects; `host/src/updates/store.rs` keeps the packages, snapshots and the fallback package file; `host/src/files.rs` holds the bounded reads and atomic writes; `host/src/storage.rs` provides origin-scoped persistent storage; `host/src/transport.rs` mediates all HTTP requests with per-origin cookie jars, epoch checks and header sanitizing; `host/src/saved_session.rs` keeps the sign-in in the system's keychain. Package verification uses signed package trust (root keys from `nsh.json`'s `updater.packages.roots` in a `TrustStore`), not a signed policy; there is no automatic revocation feed.
- `lib/shell-core.ts` defines the shared types and validators for the updater protocol. `lib/shell.ts` is the TS face of the host's `Updates` module, with a development fallback when the native module is absent. `lib/host-storage.ts` wraps the host's `ScopedStorage` as a `SyncStorage`. `lib/host-transport.ts` wraps the host's `Transport` as a `fetch` replacement, with a mock for tests.
- Both the shipped shell and the signed UI are locked down during staging; the dev `nsh.json` is unchanged. Both use `scripts/interface-config.mjs` to strip network hosts, filesystem access and webview hosts. `scripts/package-native.mjs` retains Android’s `INTERNET` permission for Rust. `scripts/staging.mjs` stages the entry file; `scripts/interface.mjs` publishes with `--build 3` so a rolled-back server can serve its older interface. Packages from before the host mediated transport and storage (direct-access packages) are not supported.
- `lib/` stands in for what the Vue code imports: `vue.ts` (refs, reactive, computed and watch over NSH signals), `pinia.ts`, `nuxt.tsx` (router, head, plugins), `vueuse.ts`, `toast.tsx`, `flow.tsx`.
- `ui/` is the Shad kit on NSH's own popups, dialogs and inputs, plus the HTML elements NSH has no tag for (tables, forms, SVG, Markdown).
- `lib/page.ts` gives the native apps what the code expects of a browser's page: a document (linkedom, so DOMPurify still cleans Markdown and SVG), `localStorage`, cookies, media queries, global keys and file dialogs. `lib/scheme.ts` follows the system's light or dark mode.
- NSH knows only part of Tailwind. `cx` in `lib/utils.ts` translates the rest while the app runs, with the lists in `lib/class-names.mjs`; the commands in `package.json` hide NSH's warnings for those. So a warning that still shows is a class without effect: add it to a list if it has an NSH equivalent, write the layout differently if not. `cx` only sees classes that go through it, so on NSH's own elements write `class={cx('tracking-wide')}`, not `class='tracking-wide'`.
- `lib/theme-bridge.ts` hands a theme's colours, radius, fonts, letter spacing and shadows to NSH. A theme's font shows only where the device has it, as on the web.
- `web/` is the platform for the browser. `web/vite.config.ts` compiles the same files with SolidJS 1.9, whose reactivity NSH follows, and points `nsh` and `nsh/*` there: `nsh.tsx`, `base.tsx` and `popups.tsx` draw NSH's components with DOM elements (popups with the browser's `popover` and `<dialog>`), `drag.ts` drags rows, `reactivity.tsx` has its signals. The files in `web/replaced/` stand in for shared ones that work around NSH. A component or prop of NSH that a page starts to use needs its web side there.
- What only a real page has goes through `lib/page-parts.ts`: `{...attributes({'data-status': …})}` for `data-*`, `aria-*`, `id` and `tabindex`, and `realPage` for a branch: tables and labels are the browser's own elements there. NSH ignores both. Leave out an attribute that the Vue page has and the specs in `../e2e` no longer find the element.
- Types and plain helpers are imported from `../legacy`, so they exist once and changes there reach this app. Stores, composables and helpers that need a store or the page (`utils/format.ts`, `utils/guard.ts`, `utils/analytics.ts` and others) have their own version here: change only that one, the Nuxt copy is frozen.

## Limits

NSH's web target only, not the SolidJS build:

- `lib/dom.ts` finds the DOM element of an NSH view through NSH's private ids, for charts, scrolling and observers. An NSH update can break it. The native apps share a polling timer and skip measurements in the background.
- NSH draws its own elements, so ids, `title` and `<label for>` are not in the DOM. The specs in `../e2e` that rely on them fail here.
- Date fields are typed (`mm/dd/yyyy`), without the browser's calendar and its icon. The same goes for the native apps.

Everywhere:

- Chart marks cannot be reached with the keyboard: SVG is drawn as an image.
- Text is cut off about one character earlier, and rows with inline badges can be up to 3 px off. The header of the request log is one line instead of two, so its rows sit 16 px higher.

The SolidJS build:

- It draws in the browser only, so the page is empty until the script has run.

Native apps only:

- The host scopes persistent storage by server origin, but not by user account within a server. Signed interfaces still share the app's downloaded code. Only sign interfaces you trust.
- The app needs a server at the root of an address, not in a folder. It defaults to `https` for every non-loopback address (including private LAN addresses); explicit `http` is accepted but warns. Only loopback (`localhost`, `127.x`, `::1`) defaults to `http`.
- A server on an old version also brings the old bugs of its interface.
- A phone cannot save a file the app made (CSV and JSON exports, chat exports, images). It needs `nsh-extra`'s `Share` module.
- Sign-in with a provider opens the browser, and the session does not come back to the app.
- A few words in highlighted HTML code get another colour.
- The request logs and the model list take about a second of CPU time to open on a desktop, other pages 0.1 to 0.3 seconds. On a phone they will feel slow.
- Code in a chat is shown plain first and gets its colours a moment later, in a reply that still streams when the block ends: highlighting a growing block takes longer than a frame.
- On Windows, only the connect screen, the download and the restart were tested, in Wine 12. The interface itself crashed there inside Wine's own text library, so it needs a real Windows.
- The apps are not tested on macOS or on physical iOS devices. The Apps workflow does not submit to TestFlight or the App Store.

## How close it is

The new chat screen in Chromium at 1152×720 uses the same local test account and provider in both builds.

| Theme | Nuxt | SolidJS |
| --- | --- | --- |
| Light | [Nuxt screenshot](../docs/nsh/nuxt-light.png) | [SolidJS screenshot](../docs/nsh/solid-light.png) |
| Dark | [Nuxt screenshot](../docs/nsh/nuxt-dark.png) | [SolidJS screenshot](../docs/nsh/solid-dark.png) |

Share of pixels that differ visibly from the web app, over 50 pages with the same data:

| Screen | Mean | Pages under 1% | Largest |
| --- | --- | --- | --- |
| 1280×800, dark | 0.49% | 42 | Budgets, 3.7% |
| 1280×800, light system theme | 0.50% | 42 | Budgets, 3.7% |
| 390×844, dark | 0.78% | 41 | Chat, 7.5% (scrolled further down) |

The native apps draw text with the system's own engine, so single pixels always differ. For them the pictures are compared by the mean colour of 8×8 pixel blocks, over 48 pages:

| App | Mean | Largest |
| --- | --- | --- |
| Linux, 1280×800 | 0.90% | Chat, 8.5% (scrolled further down, code colours) |
| Android 11 emulator, 390×844 | 5.1% | API keys, 24% (a sentence fits on one line instead of two and moves the page up) |

Android's higher figures come from text a pixel or two higher or lower and from lines that wrap at another word. The layout is the same.
