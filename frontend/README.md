# OxideChat on NSH (proof of concept)

This directory contains the [NSH](https://nsh.dev) 0.11.1 apps and the SolidJS web build. The Nuxt application in `../legacy` still supplies shared types, utilities, CSS, public assets and provider icons. The release image serves Nuxt and can carry a signed interface for installed apps. The NSH test image serves SolidJS in the browser.

## Run it

Needs the NSH CLI, Node, and the web app's dependencies (`bun install` in `../legacy`, for its provider icons).

```bash
bun install
```

With hot reload:

```bash
bun run dev --port=5174
```

It answers to `localhost`, IP addresses and `*.local`, so it can stand behind the same reverse proxy as Nuxt. Without one, set `API` to the backend's address (default `http://127.0.0.1:3000`). That can also be the `https` address of the proxy; Node must trust its certificate (`NODE_EXTRA_CA_CERTS`). NSH itself runs on the next port, here 5175, which has no API and no icons. For a phone in the same network, add `--host=0.0.0.0` and enter this computer's address with port 5174 in the app. The dev server blocks `.env` files, `keys/` directories, `*.secret`/`*.key`/`*.pem`/`*.crt` files and `nsh.json` from being served, and no longer strips the `Secure` attribute from proxied cookies: serve over HTTPS (or loopback HTTP) so session cookies survive. Binding to `0.0.0.0` prints a warning, because plain HTTP on a network interface lets browsers drop `Secure` cookies.

The packaged web app:

```bash
bun run build
```

```bash
API=http://127.0.0.1:3000 PORT=3200 node scripts/serve.mjs
```

### In the browser, with SolidJS

The same pages also build without NSH, as a normal web page with real elements, Tailwind 4 and no WebAssembly. This is meant to replace both Nuxt and NSH's web target. The Docker image shows it when it is built with `--build-arg WEB=solid`, as the test image is; releases still show Nuxt.

```bash
bun run web --port=5174 --host=0.0.0.0
```

`API` works as above. `bun run web:build` writes `.output/web`, static files that nginx serves in the Docker image by the rules of `web/nginx.conf`; `bun run web:preview` serves them for a look, on `PORT`. `bun run web:check` checks the types of `web/` and runs its tests.

`nsh package` does not type-check these files. `nsh test tests/vue.test.ts tests/native-dom.test.ts tests/ticks.test.ts tests/server-address.test.ts tests/pointer.test.ts tests/activity.test.ts tests/mobile.test.ts` runs the self-checks.

## The apps

An installed app is only a connect screen (`shell.tsx`). The user enters the address of a server, the app downloads the interface that this server ships, and runs it. So one app from a store works with servers of any version, and a server that is rolled back brings its old interface back.

`lib/shell.ts` holds the logic:

- `<server>/app/interface.json` names the version, the NSH version it needs and the checksum; `<server>/app/interface.nshpkg` is the signed interface (about 1.9 MB). NSH runs only a package signed with your key.
- When the app starts, it compares the checksum and changes to the server's interface at once. While it runs, it asks every 10 minutes and shows a notice.
- An interface that fails in its first seconds is dropped, and the connect screen says so.
- Each server has its own sign-in and settings. "Change server" is in the user menu and on the login page.

These must stay as they are once an app is in a store, because it cannot be changed for people who do not update: the two paths, the root key, and the storage key `shell` with its `server`, `sha256` and `servers`. The build number of every interface stays 2, or NSH refuses the rollback.

### Signing keys, once

```bash
NSH_KEYS_DIR="$HOME/.oxidechat-signing" bun run keys
```

The directory must be outside the repository (the script refuses in-repo paths, empty paths, and directories that already hold signing files). It writes `root.*` and `release.*` there and the public root key into `nsh.json`, which you commit. Keep `root.secret` offline: whoever has it can ship code to every app. Losing it means a new app for everyone. The release key signs the interfaces. To rotate, use a new empty directory and rebuild every app.

### The interface

For a server that runs from this checkout, before `bun run dev` or `bun run build` in `../legacy`, which serves it from `public/app/`:

```bash
NSH_RELEASE_KEY_FILE="$HOME/.oxidechat-signing/release.secret" NSH_RELEASE_CERT_FILE="$HOME/.oxidechat-signing/release.cert" bun run interface
```

Both variables must name files outside the repository; the script refuses in-repo or missing paths.

For the Docker image, from the root of the repository. Without the two arguments the image is built as before, and the apps cannot connect to it:

```bash
docker build --secret id=nsh_release_key,src="$HOME/.oxidechat-signing/release.secret" --build-arg NSH_RELEASE_CERT="$(cat "$HOME/.oxidechat-signing/release.cert")" -t oxidechat .
```

The release workflow does not pass them yet. An image that someone builds with other keys does not work with your apps. The signing step runs with `--network=none`: NSH is downloaded in a separate earlier step only when a certificate is given, and nothing is fetched during signing.

### A test server

Every push to `experiments/nsh` builds `ghcr.io/nxtcore/oxidechat:nsh` for `linux/amd64` (`.github/workflows/nsh-test-image.yml`), and `:nsh-<commit>` to go back to. No release tag is needed: the version comes from the last one and counts the commits since, such as `0.8.1-54-g9093e37`. It is also a tag of the image (`:nsh-0.8.1-54-g9093e37`) and stands in `/app/interface.json`. Other builds say what `nsh.json` says, unless Docker gets the build argument `APP_VERSION`. Releases do not use these tags. The browser and the apps both get the frontend of this directory, the browser the SolidJS build.

For the apps, the repository needs two entries under Settings → Secrets and variables → Actions. Without them the image has no interface. Use dedicated test credentials, separate from any production signing keys:

- the secret `NSH_TEST_RELEASE_KEY` with the content of a test `release.secret` (never `root.secret`)
- the variable `NSH_TEST_RELEASE_CERT` with the content of the matching test `release.cert`

On the server, use a directory of its own, so that the test gets its own database and volumes. Put `docker-compose.yml` and a `.env` there as the main README describes, with `OXIDECHAT_VERSION=nsh`. If port 8080 is taken, add a `docker-compose.override.yml`:

```yaml
services:
  oxidechat:
    ports: !override
      - "127.0.0.1:8081:8080"
```

To update it:

```bash
docker compose pull && docker compose up -d
```

### Building the apps

Results are in `.nsh/out/`. Rebuild the app for changes to NSH, native permissions, launcher icons or the connect screen. Updating the server interface alone leaves the installed icon unchanged.

| App | Command | Needs |
| --- | --- | --- |
| Android | `bun run app:android` | Android SDK (API 36), `ANDROID_HOME`, a JDK. Add `--abi x86_64` for an emulator on an Intel or AMD computer |
| Linux | `bun run app:linux` | Ubuntu 24.04 or newer |
| Windows | `bun run app:windows` | Windows; Inno Setup for an installer |
| macOS | `bun run app:macos` | A Mac with macOS 14 or newer; signed for this Mac only |

Raise the NSH version in `scripts/install-nsh.sh` only after the apps with that version are out: an older app tells its user to update.

To work on the interface itself without the connect screen, set `url` in `server.json` and run `nsh run main.tsx --target linux`.

### Instance icons

The sidebar, empty chat and browser favicon use the administrator's icon from `/api/v1/base`. The installed shell can connect to many servers and gets its launcher icon when [NSH packages the app](https://nsh.dev/docs/packaging/#icons).

Android and Windows use the same transparent SVG. Android draws [adaptive icon layers over black](https://raw.githubusercontent.com/aosp-mirror/platform_frameworks_base/master/graphics/java/android/graphics/drawable/AdaptiveIconDrawable.java), so the Android build uses a single image. A [launcher can still add a background](https://android.googlesource.com/platform/frameworks/libs/systemui/+/refs/heads/main/iconloaderlib/src/com/android/launcher3/icons/BaseIconFactory.java).

For per-instance branding, the recommended extension is an opt-in shortcut for each saved server. The shortcut would use a local copy of the icon and open that specific server. Android supports [user-approved pinned shortcuts](https://developer.android.com/develop/ui/compose/system/shortcuts/creating-shortcuts) with [bitmap icons](https://developer.android.com/reference/android/content/pm/ShortcutInfo.Builder#setIcon(android.graphics.drawable.Icon)). Windows supports [custom shortcut icons](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nf-shobjidl_core-ishelllinkw-seticonlocation) and Linux supports an [icon path in a desktop entry](https://specifications.freedesktop.org/desktop-entry/latest-single/). macOS can [change the Dock icon while running](https://developer.apple.com/documentation/appkit/nsapplication/applicationiconimage). iOS [alternate icons](https://developer.apple.com/documentation/xcode/configuring-your-app-to-use-alternate-app-icons) must ship with the app.

## Security

See the [NSH architecture plan](../docs/nsh-architecture-plan.md) for the remaining trust boundaries and release gates.

- **Native sessions live in memory.** Opening the app removes cookie records saved by earlier versions. Logout clears the cookie jar. Sign in again after each restart, including after an interface update.
- **Account changes clear private data.** Logout and account changes clear cached user data, workspace selection and chat drafts. Draft keys include the user ID.
- **Previews and images.** Solid renders code previews in an iframe with `sandbox="allow-scripts"` and an opaque origin. NSH targets show source code only. Native images accept image data, blob URLs and HTTP(S) sources on the selected server origin.
- **Local MCP requests** accept HTTP(S) URLs on `localhost`, `127.0.0.1`, `*.localhost` and `*.local`. They omit cookies and refuse redirects.
- **Updates** omit cookies, reject redirects, enforce the server origin and limit downloads to 64 KiB for the manifest and 50 MiB for the package. The package checksum must match the manifest. Desktop startup checks the saved checksum against the installed packages.
- **Signing files stay outside the repository.** Use a fresh directory for key generation. For signing, supply the existing release key and certificate through the paths listed above.
- **CI tests Nuxt and Solid.** Solid uses the stand-in provider. Build test apps with a separate test root that trusts the test certificate. A production root must never certify a test signing key.

## How it is built

- `scripts/sfc-to-nsh.mjs` drafted `pages/`, `components/`, `layouts/`, `stores/` and `composables/` from the Vue files. The drafts were then fixed by hand and formatted, so running it again with `--force` loses work.
- `lib/` stands in for what the Vue code imports: `vue.ts` (refs, reactive, computed and watch over NSH signals), `pinia.ts`, `nuxt.tsx` (router, head, plugins), `vueuse.ts`, `toast.tsx`, `flow.tsx`.
- `ui/` is the Shad kit on NSH's own popups, dialogs and inputs, plus the HTML elements NSH has no tag for (tables, forms, SVG, Markdown).
- `lib/page.ts` gives the native apps what the code expects of a browser's page: a document (linkedom, so DOMPurify still cleans Markdown and SVG), `localStorage`, cookies, media queries, global keys and file dialogs. `lib/scheme.ts` follows the system's light or dark mode.
- NSH knows only part of Tailwind. `cx` in `lib/utils.ts` translates the rest while the app runs, with the lists in `lib/class-names.mjs`; the commands in `package.json` hide NSH's warnings for those. So a warning that still shows is a class without effect: add it to a list if it has an NSH equivalent, write the layout differently if not. `cx` only sees classes that go through it, so on NSH's own elements write `class={cx('tracking-wide')}`, not `class='tracking-wide'`.
- `lib/theme-bridge.ts` hands a theme's colours, radius, fonts, letter spacing and shadows to NSH. A theme's font shows only where the device has it, as on the web.
- `web/` is the platform for the browser. `web/vite.config.ts` compiles the same files with SolidJS 1.9, whose reactivity NSH follows, and points `nsh` and `nsh/*` there: `nsh.tsx`, `base.tsx` and `popups.tsx` draw NSH's components with DOM elements (popups with the browser's `popover` and `<dialog>`), `drag.ts` drags rows, `reactivity.tsx` has its signals. The four files in `web/replaced/` stand in for shared ones that work around NSH. A component or prop of NSH that a page starts to use needs its web side there.
- What only a real page has goes through `lib/page-parts.ts`: `{...attributes({'data-status': …})}` for `data-*`, `aria-*`, `id` and `tabindex`, and `realPage` for a branch: tables and labels are the browser's own elements there. NSH ignores both. Leave out an attribute that the Vue page has and the specs in `../e2e` no longer find the element.
- Types and plain helpers are imported from `../legacy`, so they exist once.

## Limits

NSH's web target only, not the SolidJS build:

- `lib/dom.ts` finds the DOM element of an NSH view through NSH's private ids, for charts, scrolling and observers. An NSH update can break it. The native apps poll the size of the views instead.
- NSH draws its own elements, so ids, `title` and `<label for>` are not in the DOM. The specs in `../e2e` that rely on them fail here.
- Date fields are typed (`mm/dd/yyyy`), without the browser's calendar and its icon. The same goes for the native apps.

Everywhere:

- Chart marks cannot be reached with the keyboard: SVG is drawn as an image.
- Text is cut off about one character earlier, and rows with inline badges can be up to 3 px off. The header of the request log is one line instead of two, so its rows sit 16 px higher.

The SolidJS build:

- It draws in the browser only, so the page is empty until the script has run.

Native apps only:

- Signed interfaces share app storage. Server prefixes separate ordinary settings but cannot isolate downloaded code. Only sign interfaces you trust.
- The app needs a server at the root of an address, not in a folder. It defaults to `https` for every non-loopback address (including private LAN addresses); explicit `http` is accepted but warns. Only loopback (`localhost`, `127.x`, `::1`) defaults to `http`.
- A server on an old version also brings the old bugs of its interface.
- A phone cannot save a file the app made (CSV and JSON exports, chat exports, images). It needs `nsh-extra`'s `Share` module, and with it the Android NDK for each build.
- Sign-in with a provider opens the browser, and the session does not come back to the app.
- A few words in highlighted HTML code get another colour.
- The request logs and the model list take about a second of CPU time to open on a desktop, other pages 0.1 to 0.3 seconds. On a phone they will feel slow.
- Code in a chat is shown plain first and gets its colours a moment later.
- On Windows, only the connect screen, the download and the restart were tested, in Wine 12. The interface itself crashed there inside Wine's own text library, so it needs a real Windows.
- macOS is untested. There is no iOS app: it needs its own small host, like `android/`, and Apple may refuse downloaded interfaces.

## How close it is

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
