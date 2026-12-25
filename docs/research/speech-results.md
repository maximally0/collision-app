# Speech measurements

These results concern the narration module. They do not establish a universal 50 ms guarantee. There are two distinct questions to test.

* **How closely did the player follow the supplied marks?** The browser test samples the actual audio element on each animation frame, updates a text element, and records the distance from the corresponding media timestamp. This includes scheduling delay. It cannot see the time a pixel reaches a physical display or the acoustic latency of speakers or Bluetooth headphones.
* **How close are the model marks to the words in the sound?** A second, independent recognizer aligns the known English transcript to the actual generated waveform. Its alignment provides a useful cross-check with its own measurement error. It cannot substitute for human-annotated boundaries.

All tests below ran on Windows x64, Intel Core i5-11400H, on 25 December 2026. The machine was under variable concurrent load. The samples are small. The held-out lines were selected before the second check. Durations can change slightly between generations because the vocoder adds noise.

## Independent acoustic cross-check

The [raw model outputs and texts](measurements/speech-native.json) and [per-word timing differences](measurements/speech-ctc.json) cover ten original sentences per voice. Each voice spoke 136 display words. The first word of each clip begins at the playback origin by design, leaving 126 comparable boundaries per voice.

| Voice | Signed median | Median absolute | p95 absolute | Maximum absolute | Under 50 ms | Greedy ASR word edits |
|---|---:|---:|---:|---:|---:|---:|
| Mia, 7M | −2.0 ms | 10.3 ms | 32.0 ms | 69.6 ms | 124/126 | 9/136 |
| Heart, 82M | −2.7 ms | 11.8 ms | 32.7 ms | 84.6 ms | 122/126 | 4/136 |

The comparison uses an independently downloaded [Wav2Vec2 English CTC model](https://huggingface.co/Xenova/wav2vec2-base-960h/blob/main/onnx/model_quantized.onnx). The program converts the 24 kHz waveform to 16 kHz, normalizes it, computes frame logits, and finds a Viterbi alignment with blank and repeated-character constraints. It compares each predicted start with the first character's aligned frame center. The frame stride is 20 ms. Negative values mean Collision's mark was earlier. Six of 252 non-initial word boundaries missed the 50 ms target. Difficult proper nouns, mathematical expressions, accents and languages beyond English were outside this comparison. Greedy speech recognition edits can reflect spelling and recognizer mistakes as well as narration quality.

The initial calibration used ten different lines. Relative to the same recognizer, median signed errors were −77.7 ms on the compact voice and −79.8 ms on the larger voice. Removing a fixed three-frame offset corrected a duplicate adjustment for leading silence. The table reports the subsequent held-out evaluation.

The native regeneration script used Node 24.24.0 and ONNX Runtime Node 1.30.0, with two CPU threads. Mia generated 36.512 seconds of speech in 4.887 seconds, a real-time factor of 0.134. Heart generated 36.879 seconds in 73.841 seconds, a factor of 2.002. Model initialization took an additional 3.17 and 6.84 seconds respectively. The mixed-precision graph crashed native ONNX Runtime with the default optimization setting on this host. The regeneration script explicitly uses basic optimization. The browser runtime was tested separately with its normal optimized graph.

## Browser playback and inference

The [production-build browser trace](measurements/speech-browser.json) uses headless Chrome 159.0.8154.113, ONNX Runtime Web 1.31.1, a same-origin local server and cross-origin isolation. The test performs real synthesis in a worker. No cloud service or API key was used. The browser benchmark asserts that the local path makes no external requests.

* The 32-word starter clip showed all 31 transitions with playback changing from 1× to 1.5× and then 0.9×. Median wall-clock lag was 2.92 ms, p95 was 6.32 ms, and the largest observed lag was 7.23 ms after dividing media-time lag by playback rate. The five seeks landed within 0.001 ms of their requested media times according to the browser clock.
* A new 90-word passage spanning several internal phonetic blocks produced 90 marks and 25.456 seconds of audio in 4.498 seconds. The abbreviation, price, percentage and number fixture retained all 15 original token owners when expanded into speech.
* Chapter export decoded the starter story's first chapter to 45.233375 seconds of mono audio and preserved its total sample count. A separate multi-chunk synthetic-voice export produced a 1,151,508-byte WAV. Tests exercised cancellation, cache hits, per-document deletion, shared model retention and complete cache cleanup.
* The 57 bundled FLACs contain 345.691 seconds of audio with 1,144 token marks. The original 485-word starter story accounts for 138.021 seconds. All clips were decoded and compared byte-for-byte with their source PCM at generation time. The committed file payload is 9,581,315 bytes.

| Browser path | Generation | Audio | Real-time factor | Cache hit |
|---|---:|---:|---:|---:|
| Instant English | 153 ms | 1.909 s | 0.080 | 2 ms |
| Mia, first use | 4,688 ms | 3.199 s | 1.466 | 2 ms |
| Mia, warm | 649 ms | 3.023 s | 0.215 | 2 ms |
| Mia, new text while offline | 619 ms | 2.448 s | 0.253 | 2 ms |
| Mia, +3 semitones | 441 ms | 1.362 s | 0.324 | 2 ms |
| Mia, 90 words | 4,498 ms | 25.456 s | 0.177 | 6 ms |

First use includes model transfer from loopback and startup. Actual network transfer time depends on the connection. An earlier, more heavily loaded browser run took 11.05 seconds on first use and 1.56 seconds for the warm sentence. The offline row disables the browser connection after loading the worker and then requests a sentence that was never synthesized in that session.

## Fresh offline navigation and alternate runtimes

The [cold offline test](measurements/speech-pwa.json) used the application's service worker template with an 80-file speech-only manifest. It saved Mia before any generation, disabled browser networking and reloaded the page. Chrome confirmed that the response came from the service worker and that the browser was offline. The fresh page decoded 30 previews totaling 103.090 seconds, transposed a preview without fetching its full model, played every starter transition and generated previously unseen text with both Instant English and Mia. The first neural clip took 2.022 seconds for 3.212 seconds of audio. The next took 384 ms for 3.023 seconds. The test exercises the worker and its dependencies independently of the full application install flow.

| Playback test | Starter transitions | Starter p95 | Mia cold | Mia warm |
|---|---:|---:|---:|---:|
| [Single CPU thread, no isolation](measurements/speech-single.json) | 31/31 | 8.69 ms | 2.466 s | 619 ms |
| [Fresh offline navigation, isolated](measurements/speech-pwa.json) | 31/31 | 12.96 ms | 2.022 s | 384 ms |
| [WebGPU requested, isolated](measurements/speech-gpu.json) | 31/31 | 6.84 ms | 9.422 s | 1,333 ms |

These runs tested capability under varying load. Their timings cannot establish a speed ranking. WebGPU uses a mixture of CPU and GPU operators. The CPU remains the default.

An [initial GPU experiment](measurements/speech-gpu-initial.json) attempted the full mixed-precision graph. The session fell back to WebAssembly after a slow initialization, with 37.689 seconds elapsed through first output. Later in that run only three of four Hindi transitions were observed and one measured 280.7 ms of clock lag. This demonstrates an actual missed frame under load, without establishing its cause. Collision now restricts WebGPU to Mia. The follow-up run loaded Heart directly on the CPU and returned its first output in 6.330 seconds. That run captured all 63 expected transitions across the starter and seven generated clips. The worst per-clip p95 was 7.97 ms. The benchmark now reports incomplete transition counts or p95 at or above 50 ms as a failing exit code.

## Multilingual playback

Each row represents a short unbundled phrase generated in the production browser worker, decoded, played at 1× and sampled at frame boundaries. All 32 expected transitions were observed. Relative lag divides each delay by the duration of its own word and reports the 95th percentile. For clips with four or five transitions, the reported p95 is the largest observed value. This table measures clock-following behavior. It does not assess how a native speaker would rate the pronunciations.

| Voice | Language | Generation | Audio | Transitions | Median lag | p95 lag | Relative p95 |
|---|---|---:|---:|---:|---:|---:|---:|
| Heart | American English | 11.112 s | 1.626 s | 4/4 | 5.75 ms | 8.17 ms | 6.57% |
| George | British English | 5.261 s | 2.323 s | 5/5 | 3.55 ms | 4.46 ms | 0.89% |
| Dora | Spanish | 2.964 s | 2.095 s | 5/5 | 3.40 ms | 4.82 ms | 2.02% |
| Siwis | French | 2.999 s | 1.541 s | 4/4 | 2.58 ms | 3.40 ms | 4.53% |
| Sara | Italian | 4.219 s | 2.166 s | 5/5 | 3.42 ms | 7.30 ms | 3.42% |
| Dora | Brazilian Portuguese | 3.175 s | 2.072 s | 5/5 | 1.88 ms | 4.77 ms | 1.91% |
| Alpha | Hindi | 3.888 s | 2.332 s | 4/4 | 1.40 ms | 4.34 ms | 0.71% |

Heart is the first large model request in this run. Subsequent voices reuse its graph. The larger neural engine can take longer than real time. Users on a constrained CPU can switch to an Instant voice or prepare the chapter before playback.

## Player integration and regression checks

The [playback test](../../tests/speech/playback.mjs) instantiates Collision's actual player, media element, mixer and narration code in a production Vite build. Three separate Chrome runs passed with no external requests. The controls are driven through the player API, independently of the reader UI.

| Trace | Seek and pause | Live voice changes | Largest distance from requested onset when paused | Switch to Instant during neural inference |
|---|---:|---:|---:|---:|
| [First](measurements/speech-player.json) | 40/40 | 5/5 | 12.61 ms | 148 ms |
| [Second](measurements/speech-player-2.json) | 40/40 | 5/5 | 11.43 ms | 164 ms |
| [Third](measurements/speech-player-3.json) | 40/40 | 5/5 | 13.87 ms | 160 ms |

The voice tests used Mia, Heart, Emma and Michael. The checks compare the requested word with the player cursor immediately after play and pause. The distance includes any audio that actually played before the pause. An earlier regression returned the preceding word when the media clock truncated a fractional microsecond. The player now allows a two-microsecond tolerance. A 120 ms pause had zero observed clock movement in all three runs. Switching to the original recording, back to speech, and back to the recording preserved the target word.

The delayed-chapter test held new audio back for at least 330 ms. Session time stayed still and background audio was disabled during that wait. Both resumed at the next chapter. A jump past a pending chapter canceled the old prefetch. A local provider verified that a change of cloud voice ID invalidated the prior clip and waited for an explicit play request. No paid call was made.

Each run also checked 54 display tokens using real Instant speech. All retained native event marks, including localized decimals, clock times, Hindi and Arabic text, accented names, an emoji, arithmetic and a 400-character middle token. Correct ownership alone does not establish the accuracy of every pronunciation.

An offline 48 kHz audio graph measured 576 samples of lookahead through two sequential compressor stages, matching the narration chain at the time of measurement. This adds 12 ms before device latency. None of the media-clock tables include this processing time or the physical display and audio output delays.

## Verification boundaries

The local voice unit tests cover native event mapping, source token ownership, non-English names, localized prices and clock times, transposition, bounded PCM, long inputs, scoped cache deletion, desktop asset verification and bundled file consistency. The ElevenLabs adapter has metadata, request privacy and PCM decoding tests using a locally constructed response. No paid cloud request was sent. This report does not claim a production cloud integration was exercised, universal intelligibility, hardware audio latency, or physical device testing beyond the stated host.

[Reproduction instructions](../SPEECH.md) include exact commands for the browser, the held-out generator and the independent aligner.
