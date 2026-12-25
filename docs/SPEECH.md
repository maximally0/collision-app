# Narration and aligned speech

Collision has 30 local narrators across 11 languages, plus an optional ElevenLabs connection. The source, voice and pitch choices determine the audio. Playback speed can change without regenerating it.

## Choosing a voice

| Language | Neural voices | Small offline option |
|---|---|---|
| English, US | Mia, Heart, Bella, Nicole, Michael, Puck | Instant English |
| English, UK | Emma, George | Instant English uses a US accent |
| Spanish | Dora, Alex | Instant Spanish |
| French | Siwis | Instant French |
| Hindi | Alpha, Beta, Omega, Psi | Instant Hindi |
| Italian | Sara, Nicola | Instant Italian |
| Portuguese, Brazil | Dora, Alex | Instant Portuguese |
| Arabic, Dutch, German, Polish, Turkish | — | One Instant voice per language |

**Start with Mia for English.** The smaller model loads faster and generated speech faster than playback in our warm desktop test. The larger voices use more CPU and can pause between passages on slower machines. The Instant voices have a distinctive synthetic sound and work without a neural download.

* Each local voice has a short audio preview. Changing the preview pitch works from that clip. Previews do not need to load a neural model or send personal text anywhere.
* Mia loads approximately 35 MB, including the pronunciation lexicon and voice style. The remaining neural voices share an 86 MB graph. Each adds a 522 KB style. English requires a roughly 3 MB pronunciation lexicon for each accent. These figures exclude the inference runtime.
* The starter story and the first two chunks of each bundled book include Mia audio. Three other voices also include the opening story chunk. These recordings use the same token mapping as live synthesis. Playing a starter clip alone does not install a voice for new text.
* On the web, download voices before going offline and allow the service worker to finish installation. Browser storage eviction or clearing site data can remove downloaded voices. A self-hosted app needs HTTPS or localhost to verify model hashes and enable the service worker. Desktop builds include all 30 local voices. The desktop engine verifies the installed files directly and avoids duplicating their weights in the browser cache.
* Use pronunciation overrides for proper names, abbreviations and technical notation. A multiword replacement stays attached to its original display token. Unfamiliar names, mixed scripts, ambiguous words and complex formulae may still need a correction.

## What runs where

1. The document layer preserves written text, normalized speech, offsets and structure. The player asks for a compact sentence-aware chunk. Pronunciation overrides change the identity of that clip.
2. For bundled material, the engine matches the exact normalized words and voice and loads local FLAC audio. For other text, it first checks the document-specific audio cache. Identical requests share one inference job. Each listener can cancel its own interest.
3. A dedicated worker uses [Spellophone](https://github.com/Spelling-Creator/spellophone) and eSpeak NG. English neural voices use [Misaki](https://github.com/hexgrad/misaki) pronunciation dictionaries, contextual rules and an eSpeak fallback. Other neural languages use eSpeak phonemes. A display word owns every phonetic symbol created by its spoken expansion.
4. [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html) runs the selected Kokoro graph. WebAssembly is the default. Mia can optionally use WebGPU, with CPU fallback for unsupported operators or unavailable hardware. The larger voices use the CPU because their mixed-precision graph proved unreliable on WebGPU. Isolated pages can use up to four CPU threads. This requires same-origin opener isolation, cross-origin embedder isolation and resources compatible with those policies.
5. The graph emits PCM and one integer duration for each input symbol, including gaps and padding. Every decoder frame is 600 samples at 24 kHz. Collision validates the total against the actual waveform and splits whitespace frames at the midpoint. It accounts for the crop applied to the waveform's leading silence. Long inputs split into smaller phonetic blocks with source ownership preserved.
6. Instant voices provide word events with text and PCM offsets. The cloud adapter requires original-character alignment and rejects malformed responses. A word onset has confidence 1 for a native source mark. Missing onsets, such as unspoken punctuation, carry 0. This field records provenance. It is not a calibrated likelihood of correct pronunciation.
7. PCM is normalized with bounded gain, a peak ceiling and short edge fades. A windowed-sinc resampler transposes pitch by up to four semitones. The timeline accounts for the output sample rate. The player uses the media clock and pitch-preserving playback rate, with the document token index as the persistent cursor.
8. Local chapter export yields mono, 16-bit PCM in a 24 kHz WAV. The export decodes bundled FLAC clips, reuses generated PCM and writes a single header. Chapter export does not include ambient audio, binaural tones, original media, or cloud voices. A long chapter may exhaust browser memory before the WAV format limit.

## Privacy and cleanup

The PWA fetches local speech assets from its own origin. The deployment build fetches pinned public weights. After deployment no third-party model host is needed by the reader.

The optional ElevenLabs adapter sends the normalized text of each requested passage and the supplied voice ID to [the provider's timestamp endpoint](https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps). It uses a key in the request header, with redirects blocked and cookies omitted. Cloud use can incur charges. A cloud preview sends a short sample line. The built-in player does not automatically prefetch the next paid clip. Provider-side retention and account history are controlled by the provider.

Credentials never enter the speech worker, URLs or storage. Generated speech, including cloud responses, is personal data. Clips and marks are stored together in IndexedDB under hashed identities. The cache evicts least recently used clips above 160 MiB of encoded clip data. The index uses a digest of the document ID so different books with identical phrases can be deleted independently. Hashing this index does not encrypt audio or marks. Protect local storage through normal device and browser controls.

| Operation | Effect |
|---|---|
| clearDocumentSpeech(id) | Cancels active narration requests for the book and removes its cached versions across voices, pronunciations and pitches. |
| clearSpeechCache() | Stops active synthesis, clears cached clips and releases the worker. The public app assets and downloaded voice weights remain available. |
| removeVoice(id) | Deletes that neural style and its cached clips, then discards unshared model and dictionary files. |
| removeAllVoices() | Deletes the voice download store. To remove personalized clips too, call clearSpeechCache(). |
| speechCacheUsage() | Reports the number and encoded byte size of personal clips. It excludes static app files and model weights. |

Deletion of a local cache cannot revoke an already exported file or remove records at a cloud provider. A downloaded desktop package retains its static models and public samples.

## Integration notes

Import from src/speech/index.ts. Pass a stable documentId for every personal synthesis, background fetch and export. Use prepare() from src/core/document.ts to apply pronunciation rules before calling speech functions. Provide an AbortSignal to cancel work when a document or voice changes. The result has one mark per input token, with start and end in seconds relative to that clip.

    const controller = new AbortController()
    const voice = voiceForLanguage(document.language, defaultVoice)
    const request = { documentId: book.id, voice, pitch: 0, signal: controller.signal }
    const { start, end } = reading.chunks[0]
    const clip = await synthesize(reading.tokens.slice(start, end), request)
    const url = URL.createObjectURL(clip.blob)
    audio.src = url
    audio.preservesPitch = true
    await audio.play()
    // On an animation frame, use atTime(clip.marks, audio.currentTime).
    // Revoke url once the media element releases it.

Use streamSpeech(tokens, request) as an async iterator for longer passages. It yields completed chunks with relative start and exclusive end indices. This is progressive chunk generation. The engine does not expose half-finished PCM from a neural inference pass.

## Reproduce the checks

Run these commands at the repository root with Node 24 and an installed Chrome browser. The browser benchmark starts an ephemeral loopback-only server for an isolated production build. It does not contact a cloud speech provider.

    npm ci
    npm run assets
    npx vitest run tests/speech/
    node tests/speech/playback.mjs
    node scripts/bench-speech.mjs --languages --stress
    node scripts/bench-speech.mjs --single-thread
    node scripts/bench-speech.mjs --gpu --languages
    node scripts/bench-speech.mjs --pwa --stress

The playback check exercises the production player with the local voices and an audio element. The test supplies local speech when checking provider ID changes and holds one local request open to exercise buffering. It does not require a cloud account. The browser checks save public test results in `.cache/speech/measurements/`. They do not open the reader's normal browser profile.

The audio regeneration and independent timing checks are optional. They require FFmpeg, the local Node ONNX runtime installed with the development environment, and Python with numpy, scipy and onnxruntime for the independent check. A first run of the Python check fetches a pinned public English recognizer into .cache/speech. No recordings are sent out.

    node --import tsx scripts/generate-narration.ts --holdout
    python scripts/check-speech.py --folder holdout

To regenerate the public clips, run the following command. It replaces the app's sample audio and mark manifest. Each newly encoded FLAC is checked by decoding and comparing its PCM with the generated waveform. Pseudo-random vocoder noise can yield slightly different samples across runs. Keep each waveform with the corresponding manifest.

    node --import tsx scripts/generate-narration.ts

See [model research](research/speech.md), [measurements](research/speech-results.md) and [third-party credits](../public/licenses/Speech.txt).
