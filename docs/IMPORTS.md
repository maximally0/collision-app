# Bringing material into Collision

Open **Add to library**. Choose files, drop a file into the app, paste text, or supply a public HTTPS link. A readable copy is saved with the item. The reader uses this copy for narration, search, chapter navigation and speed reading. Uploaded originals are retained separately, so cleanup and OCR do not rewrite your files.

## Choose an import method

| Source | Recommended path | What to expect |
| --- | --- | --- |
| PDF | Choose the original PDF | Embedded text first, automatic English OCR on image-only pages, outline entries and an original-page viewer. |
| Scans and screenshots | PNG or JPEG at a legible resolution | On-device OCR. Supported browsers can also decode WebP, BMP, GIF and AVIF. Animated images contribute a still frame. |
| EPUB | Choose an unencrypted EPUB | Spine order, headings, book metadata and an embedded cover when present. Nonlinear sections and navigation pages are skipped. |
| DOCX | Choose a Word export | Paragraphs, paragraph styles, inline formatting runs and table text. Headers, footers and table-of-contents styles are skipped. |
| PPTX | Choose the presentation | Slides in presentation order, titles, body text and speaker notes. For image-only slides, export the deck as a PDF for OCR. |
| Text or Markdown | Choose TXT, MD or Markdown, or paste plain text | Unicode text, headings, paragraphs and some legacy Windows encodings. Markdown files use a full parser. Pasted text recognizes headings and timestamped transcripts. |
| Web articles and blogs | Paste a public HTTPS URL or import saved HTML | Heuristic article extraction discards common navigation, embedded media and active content. Some websites require the [Collision Clipper](CLIPPER.md) or a manual text selection. |
| Wikipedia | Paste an article URL | The corresponding language edition’s public API supplies article text and headings. |
| RSS or Atom | Open a feed file or a public feed URL | Up to 500 entries. Opening a feed does not download every linked article or media enclosure. |
| Podcasts | Select an episode in an imported feed | A published transcript is preferred. A timed transcript can accompany the original recording. With explicit permission the local transcription path can process a recording without captions. |
| YouTube | Paste the URL and an authorized transcript, or attach authorized SRT, VTT or SBV captions | Collision does not fetch YouTube videos or private captions. A URL alone does not supply a transcript. The original video stays on YouTube. |
| Audio or video | Choose a local recording with an optional caption file | Original media is retained. Browser codec support determines playback and local decoding. MP3 and WAV are good fallbacks. Video import reads the audio track. |
| SRT, VTT or SBV | Choose the file alone or alongside its recording | Cue timings and embedded WebVTT word boundaries are preserved. Untimed intervals get estimated word positions. |

Some documents contain text that looks right on the page but extracts in the wrong order. Check dense tables, mathematical notation, images, footnotes and multi-column layouts against the source. For a protected file, obtain an authorized readable export. The importer does not unlock files.

## How to get the best timed transcript

1. **If you already have timed captions**, import the recording and captions together. Confirm that the recording is the same edit. This avoids loading a recognition model. If the first cue is beyond the end of the recording, choose the matching files.
2. **If you only have a recording**, enable **Transcribe on this device**. Select the spoken language when you know it. Automatic detection uses the first audible window. Code switching, background noise, names and accents can cause errors.
3. **For an authorized copied transcript**, keep the timestamps. Lines may start with `0:03`, `[0:03]` or `1:02:03`. A timestamp may occupy its own line. Paste at least two increasing times. The final interval and word subdivisions are estimates.
4. **For a podcast**, open the desired episode only. A timed publisher transcript can still be read when the recording is unavailable. Plain publisher transcripts are readable without an audio track.

Generated captions should be reviewed before quotation or publication. A visible highlight tied to the playback clock does not establish the accuracy of an acoustic boundary. If automatic transcription omits speech or mistranscribes a poor recording, pair a verified sidecar with the original.

### Timing data

Each cue and word carries text and a start and end in seconds on the original media timeline. Source marks remain separate from generated narration. The importer exports provenance grades so the reader can distinguish caption markers from derived timing.

| Evidence | Word grade | Meaning |
| --- | ---: | --- |
| One word bounded by supplied timestamps | 1.00 | The source supplies the interval. |
| Local speech recognition | 0.70 | Whisper predicts the word interval from the audio. |
| Multiple words inside a caption interval | 0.35 | Subdivision by approximate length and punctuation. |
| Copied line timestamps or a flagged recognition interval | 0.25 | Estimated subdivisions or low-confidence recognition. |

Grades describe the method. They are not calibrated probabilities. The tokenizer may further lower grades when one source word spans several reader tokens.

## Privacy and offline use

Files are processed in the app. No transcription API account or key is needed. OCR, speech recognition, PDF and archive workers load same-origin resources. The browser may need a connection on first use to fetch the corresponding tools. On the hosted PWA, successfully fetched tools can be cached by the service worker while storage is available. A fresh profile, cache eviction or an application update can require another download. A complete local installation serves these assets directly.

The default Whisper Base recognition model uses about 79.6 MB. Its WebAssembly runtime adds about 28.8 MB on a cold browser. An English OCR session needs a roughly 3 MB language file and one compatible Tesseract runtime. An attached caption file bypasses speech recognition.

A URL import contacts the requested publisher from your device. Wikipedia imports contact the relevant language edition of Wikipedia. An episode may contact the publisher, caption host and audio host. Remote requests omit credentials and referrer headers. The destination can still see information inherent to the request, including your IP address and requested URL. Use a local file when the URL contains private access tokens. Collision stores source addresses for attribution and reopening. The clipper omits the URL by default.

Website cross-origin policies still apply. If a publisher rejects a browser request, use **Save page as HTML**, the [clipper](CLIPPER.md), or paste material you are authorized to read. There is no automatic third-party proxy.

## Limits and error recovery

- The original file limits are 150 MiB for PDF, EPUB, DOCX and PPTX, 40 MiB for raster images, 12 MiB for text and 512 MiB for audio or video. Extracted text is also capped at 12 × 1,048,576 UTF-16 code units.
- PDF imports are capped at 2,000 pages. OCR images are limited to 50 megapixels and 16,384 pixels on either side. Processing canvases are bounded to eight megapixels and 4,096 pixels on either side.
- ZIP containers are inspected in a worker. Imported entries must have safe paths and supported compression. Limits are 12,000 entries, 24 MiB per selected entry and 56 MiB total selected expanded data. Embedded covers are limited to 4 MiB.
- A document can contain up to 6,000 sections and 120,000 paragraphs. Plain text and subtitle imports allow 400,000 lines. Captions can have up to 80,000 timed cues, 32,768 characters per cue and 500,000 total word intervals. Automatic recognition stops after 125,000 word boundaries or eight hours of source duration. Split longer recordings into episodes or use existing captions.
- The preferred audio path streams decoded packets through bounded PCM windows. Without compatible browser audio decoding, the full-buffer fallback is limited to 48 MiB and 30 minutes, with a known duration. Browser and OS codec support varies, particularly for AAC, MP4, MOV and MKV.
- Large imports still require free local storage for the original and the reading layer. Cancel the import before closing the tab, then retry with a smaller source if the device is under memory pressure.

## Integrating the importer

The stable entry point is [src/ingest/index.ts](../src/ingest/index.ts). All operations return plain data and optional `Blob` fields. No external markup is mounted into the reader.

```ts
import { importFile, importText, importURL, importEpisode, openPDFPreview } from './src/ingest'
import type { ImportOptions } from './src/ingest'

const controller = new AbortController()
const options: ImportOptions = {
  signal: controller.signal,
  onProgress: (label, fraction) => showImportProgress(label, fraction),
}
const book = await importFile(selectedFile, options)
const notes = importText(clipboardText, 'Field notes')
const paired = await importFile(recording, { ...options, subtitles: captionFile })
const episodeList = await importURL(feedURL, options)

async function whenEpisodeSelected(index: number, allowRecognition: boolean) {
  const episode = episodeList.feed?.[index]
  if (episode) return importEpisode(episode, { ...options, allowModelDownload: allowRecognition })
}

if (book.format === 'PDF' && book.source) {
  const preview = await openPDFPreview(book.source, controller.signal)
  try { await preview.render(1, canvas, 900) }
  finally { await preview.close() }
}
```

`importText` is synchronous. All file, URL, network and PDF-preview operations are asynchronous. `onProgress` reports a stage label and a fraction between 0 and 1. `AbortController.abort()` interrupts cancellable work. PDF pages are one-based and `pageStarts[].paragraph` is zero-based across chapters. The reader’s [document preparation layer](../src/core/document.ts) creates normalized tokens, sentence boundaries and source marks.

Use `npm run assets` for the packaged parser and OCR files and `npm run models:asr` for the pinned, SHA-256-verified Whisper files. Both are included in `npm run build`. For a self-hosted installation, preserve `/ingest/` and `/ort/`, serve module workers with JavaScript MIME types and serve `.wasm` as `application/wasm`. Do not rewrite missing asset paths to the HTML shell.

The recognition worker fetches `/ingest/asr/manifest.json` and streams verified same-origin model parts of at most 8 MiB each. No service worker is required to reassemble the files. For a smaller self-hosted build, set `COLLISION_ASR_MODEL=tiny` before `npm run build`. Whisper Tiny uses 43.6 MB and made more transcription errors in the [recorded-speech benchmark](INGEST_TESTS.md). Both builds have the same runtime. See [technology research](research/imports.md) for the original selection criteria.
