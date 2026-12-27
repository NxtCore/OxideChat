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

`nsh package` does not type-check these files. `nsh test tests/vue.test.ts` runs the self-check of the Vue layer.

## How it is built

- `scripts/sfc-to-nsh.mjs` drafted `pages/`, `components/`, `layouts/`, `stores/` and `composables/` from the Vue files. The drafts were then fixed by hand and formatted, so running it again with `--force` loses work.
- `lib/` stands in for what the Vue code imports: `vue.ts` (refs, reactive, computed and watch over NSH signals), `pinia.ts`, `nuxt.tsx` (router, head, plugins), `vueuse.ts`, `toast.tsx`, `flow.tsx`.
- `ui/` is the Shad kit on NSH's own popups, dialogs and inputs, plus the HTML elements NSH has no tag for (tables, forms, SVG, Markdown).
- Types and plain helpers are imported from `../frontend`, so they exist once.

## Limits

- **Web only.** `lib/dom.ts` finds the DOM element of an NSH view through NSH's private ids, for charts, scrolling and observers. An NSH update can break it, and native targets need `measure`, `reveal` and `onLayout` instead.
- NSH draws its own elements, so ids, `title` and `<label for>` are not in the DOM. The specs in `../e2e` that rely on them fail here.
- Chart marks cannot be reached with the keyboard: SVG is drawn as an image.
- Date fields are typed (`mm/dd/yyyy`), without the browser's calendar and its icon.
- On a phone, a gateway model's rows hide the model name where the web page grows wider than the screen.
- Text is cut off about one character earlier, and rows with inline badges can be up to 3 px off. The header of the request log is one line instead of two, so its rows sit 16 px higher.

## How close it is

Share of pixels that differ visibly from the web app, over 50 pages with the same data:

| Screen | Mean | Pages under 1% | Largest |
| --- | --- | --- | --- |
| 1280×800, dark | 0.52% | 42 | Budgets, 3.9% |
| 1280×800, light system theme | 0.52% | 42 | Budgets, 3.9% |
| 390×844, dark | 0.89% | 39 | Chat, 7.6% (scrolled further down) |
