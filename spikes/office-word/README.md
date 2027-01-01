# Word add-in test (HEN-184)

A throwaway add-in that answers the open technical questions before we build the real one. Its code is not kept.

It is a small server in front of an existing OxideChat. It adds `/office/*` and passes everything else through, so OxideChat itself is not changed.

## What it answers

| Question | Result to look at |
| --- | --- |
| Does the pane load with its own CSP, on which Microsoft hosts? | `frame`, `csp-violations`, `host` |
| Does the rest of the app still refuse to be framed? | `app-refuses-framing` |
| Does reading `window.parent` throw? Are the history functions gone, and can they be put back? | `window-parent`, `history-after-office-js`, `history-restored` |
| Does sign-in through the Office dialog work, and does it last? | `dialog`, `token`, `still-signed-in`, `cookie-in-pane` |
| Does an answer stream? | `stream` |
| How long may a search text be? | `search-length` |
| Does a tracked edit in the middle and at the end of a paragraph touch only the changed words? | `tracked-edit-middle`, `tracked-edit-long`, `only-the-change-is-tracked`, `neighbours-unchanged` |
| Which way of reading a paragraph is right after an edit? | `read-back`, `read-back-variants` |
| Can a paragraph still be used after the list of paragraphs is loaded again? | `held-paragraph-after-reload` |
| Do paragraph IDs survive inserts and edits? | `paragraph-id`, `paragraph-id-after-edit` |

## Start it

Use a test instance of OxideChat 0.9 or later with one enabled chat model and an email and password user. Single sign-on returns to the instance's own `BASE_URL`, so it only works here if that is the address of this server.

Word needs HTTPS. On the computer that runs Word:

```bash
bun install
bunx office-addin-dev-certs install
export TLS_CERT=~/.office-addin-dev-certs/localhost.crt TLS_KEY=~/.office-addin-dev-certs/localhost.key
export PUBLIC_ORIGIN=https://localhost:3200 UPSTREAM=https://your-test-instance.example.com
bun start
```

The server listens on this computer only. Word on another computer needs its own copy, or an HTTPS address that leads here, set as `PUBLIC_ORIGIN`. Whoever has that address also reaches the OxideChat behind it.

Then download the manifest from `https://localhost:3200/office/manifest.xml` and load it:

- **Word on the web:** Home > Add-ins > More Settings > Upload My Add-in > Browse > Upload. The browser remembers it until its data is cleared.
- **Word on Mac:** copy it to `~/Library/Containers/com.microsoft.Word/Data/Documents/wef/` (create the folder), restart Word, open a document, then Home > Add-ins.
- **Word on Windows:** share a folder and put the manifest in it. Under File > Options > Trust Center > Trust Center Settings > Trusted Add-in Catalogs, enter the folder's network path, choose Add catalog and tick Show in Menu. Restart Word, then Home > Add-ins > Advanced > SHARED FOLDER.

## Run it, once per Word version

1. Open a **new, empty document** and the pane from the Home tab.
2. Press the buttons from top to bottom: environment, sign in, stream, edit tests.
3. Look at Clause 1: Word must show "short" replaced by "brief" as a tracked change. Reject it in the Review tab.
4. Press **Save results**. The file appears in `results/`.
5. Close Word, open it again with another document and open the pane. `still-signed-in` must pass. Save again.

If the pane stays blank, a Microsoft host is probably missing from `frame-ancestors`. The blocked host appears in the browser's console. Start once with `CSP_MODE=report` to load the pane anyway: the `frame` result then lists the hosts.

## Without Word

`bun run selftest` drives the pane in Chromium and WebKit with a stand-in for Office.js, against the real OxideChat at `UPSTREAM`. It creates an admin and a provider there, so point it only at an empty test instance. It checks our code, not Word.
