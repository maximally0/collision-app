# Collision Clipper

Capture a readable copy of a web article or a selection when a website prevents a direct URL import. The extension reads the open tab after you click its toolbar button. You decide which text reaches your library.

## Install on desktop

1. Download `collision-clipper.zip` from Collision’s downloads page, or build the package below. Extract it into a folder that you will keep.
2. Open `chrome://extensions` in Chrome or `edge://extensions` in Microsoft Edge.
3. Enable **Developer mode** and choose **Load unpacked**. Select the folder containing `manifest.json`.
4. Pin **Collision Clipper** in the browser toolbar.

This is an unpacked Manifest V3 extension. There is no automatic update service. To update, replace the files in the same folder and click **Reload** on the extensions page. If a managed browser disallows unpacked extensions, use the normal file or paste import.

See the [Chrome installation guide](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked) or the [Microsoft Edge sideloading guide](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading).

## Save a page

1. Open an article you have permission to save. Optionally select a passage.
2. Click the Collision icon. If a passage is selected, the preview opens on **Selection**. Choose **Article** for the full text. Check the preview and word count.
3. Optionally enable **Include source link**. This adds the HTTPS origin and path. The path can still contain private information.
4. Choose **Save article** or **Save selection**. Drag the downloaded HTML file into Collision. The title, author metadata, language and section headings travel with the text when available.
5. For plain text, use **Copy text** and paste into **Add to library**. Clipboard permissions vary by browser. The HTML file preserves more metadata.

## What the extension reads

The [activeTab permission](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) grants temporary access after your action. The `scripting` permission runs the included extraction script in the main frame’s isolated world. There are no persistent host permissions, background tasks, external scripts, analytics or remote requests.

The extractor looks for an article, a main region or the page body. It skips common navigation, forms, editing surfaces, hidden content, frames and media. Selection uses the same filter. An article may still include private text, so review the preview before saving. The preview displays the domain. The file leaves out the original URL unless you opt in. Query strings, fragments and credentials are always omitted.

Saved files contain escaped text, headings, metadata, local styling and a restrictive content policy. Files and clipboard contents are controlled by your operating system. Deleting a Collision library item will not delete a downloaded file or clear clipboard history.

## Limits and troubleshooting

- Use a regular HTTP or HTTPS web article. Browser settings pages, extension stores, internal PDF viewers, closed frames, canvases, images and protected documents may be inaccessible. Import a local file or an authorized transcript instead.
- Scroll through a lazy-loaded article before clipping. If the wrong article is selected, select just the desired text.
- A single capture is limited to 1,500,000 characters and 25,000 blocks. Large pages may require a shorter selection.
- Current Chromium desktop browsers are the target. The automated popup test runs Chrome for Testing. Edge and other Chromium variants have separate extension policies.

## Build and verify

From the repository root, after `npm ci`, run the following commands.

```sh
node scripts/prepare-clipper.mjs
npx playwright install chromium
node tests/ingest/clipper.mjs
```

The builder reads [the extension source](../extensions/clipper/), embeds fonts, icons and licenses, checks the permission list, and verifies the compressed archive byte for byte after decompression. It writes `public/downloads/collision-clipper.zip` and prints a SHA-256 digest. The archive uses a fixed entry order and modification time. Use the same locked dependencies for a repeat build.

The test extracts the distributable into a fresh profile under `.cache/ingest/`. It invokes the real toolbar action in Chrome for Testing against a synthetic local fixture, checks filtered partial selection and full-article views, and downloads the HTML through the popup. A test double captures the text passed to the clipboard API so the OS clipboard remains untouched. The downloaded file and screenshot are saved as `.cache/ingest/clipped.html` and `.cache/ingest/clipper.png`. The [ingestion browser suite](IMPORTS.md) reads the saved HTML back into Collision.
