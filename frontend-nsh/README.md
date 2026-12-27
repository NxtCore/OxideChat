# OxideChat on NSH (proof of concept)

The Nuxt frontend in `../frontend`, ported to [NSH](https://nsh.dev) 0.11.1. It talks to the same backend and is meant to look and behave the same. Nothing in `../frontend` or the backend changed, and nothing deploys this folder.

## Run it

Needs the NSH CLI, Node, and the web app's dependencies (`bun install` in `../frontend`, for its provider icons).

```bash
bun install
```

```bash
bun run build
```

```bash
API=http://127.0.0.1:3000 PORT=3200 node scripts/serve.mjs
```

`nsh package` does not type-check these files. `nsh test tests/vue.test.ts tests/native-dom.test.ts tests/ticks.test.ts` runs the self-checks.

### As a desktop or an Android app

Set `url` in `server.json` to the address the web app is served from. It must answer `/api` and the static files.

```bash
nsh run main.tsx --target linux
```

```bash
nsh package main.tsx --target android
```

An Android package is built for ARM phones; add `--abi x86_64` for an emulator. Android refuses plain `http` to a server that is not on the device, so a phone needs an `https` address.

## How it is built

- `scripts/sfc-to-nsh.mjs` drafted `pages/`, `components/`, `layouts/`, `stores/` and `composables/` from the Vue files. The drafts were then fixed by hand and formatted, so running it again with `--force` loses work.
- `lib/` stands in for what the Vue code imports: `vue.ts` (refs, reactive, computed and watch over NSH signals), `pinia.ts`, `nuxt.tsx` (router, head, plugins), `vueuse.ts`, `toast.tsx`, `flow.tsx`.
- `ui/` is the Shad kit on NSH's own popups, dialogs and inputs, plus the HTML elements NSH has no tag for (tables, forms, SVG, Markdown).
- `lib/page.ts` gives the native apps what the code expects of a browser's page: a document (linkedom, so DOMPurify still cleans Markdown and SVG), `localStorage`, cookies, media queries, global keys and file dialogs. `lib/scheme.ts` follows the system's light or dark mode.
- Types and plain helpers are imported from `../frontend`, so they exist once.

## Limits

- On the web, `lib/dom.ts` finds the DOM element of an NSH view through NSH's private ids, for charts, scrolling and observers. An NSH update can break it. The native apps poll the size of the views instead.
- NSH draws its own elements, so ids, `title` and `<label for>` are not in the DOM. The specs in `../e2e` that rely on them fail here.
- Chart marks cannot be reached with the keyboard: SVG is drawn as an image.
- Date fields are typed (`mm/dd/yyyy`), without the browser's calendar and its icon.
- On a phone, a gateway model's rows hide the model name where the web page grows wider than the screen.
- Text is cut off about one character earlier, and rows with inline badges can be up to 3 px off. The header of the request log is one line instead of two, so its rows sit 16 px higher.

Native apps only:

- The session cookie is kept unencrypted in the app's own directory. Move it to the system's key store before a release.
- A phone cannot save a file the app made (CSV and JSON exports, chat exports, images). It needs `nsh-extra`'s `Share` module, and with it the Android NDK for each build.
- Sign-in with a provider opens the browser, and the session does not come back to the app.
- A few words in highlighted HTML code get another colour.
- The request logs and the model list take about a second of CPU time to open on a desktop, other pages 0.1 to 0.3 seconds. On a phone they will feel slow.
- Code in a chat is shown plain first and gets its colours a moment later.
- macOS, Windows and iOS are untested.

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
