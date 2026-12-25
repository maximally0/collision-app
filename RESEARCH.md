# Before the build

Research pass on 25 December 2026. This records product and engineering choices. It does not assert that a private, paid or authenticated feature was tested. See [coverage](FEATURE_PARITY.md) for the release audit.

## Visual reference index

These are reference links, not assets to redistribute. The [detailed library](docs/research/visual-library.md) includes more sources and observations.

| Surface | View or walkthrough | What to examine | Decision |
|---|---|---|---|
| First visit | [Speechify](https://speechify.com/) and [web](https://speechify.com/web/) | A visible sample, clear play path and file examples | Live passage and controls embedded in the hero. No setup wall. |
| Document | [Desktop example](https://website.cdn.speechify.com/tab-text-to-speech-desktop.png?quality=95&width=2800) and [web help](https://help.speechify.com/en/collections/4059654-speechify-for-web) | Visual priority of text, compact player, selected fragment | Reserve a stable measure, separate page tint from accent and keep a transport reachable. |
| Mobile | [iPhone and iPad](https://speechify.com/ios/) and [versioned iOS walkthrough](https://www.youtube.com/watch?v=A_0DMgvW7bg) | Scanning, sheet navigation, controls near the thumb | Preserve the position while a sheet opens. One primary action. |
| Import and skip | [Auto-skip](https://speechify.com/blog/how-to-autoskip-content-in-speechify/) and [video](https://www.youtube.com/watch?v=XzCTsmPuD10) | Unwanted page furniture and configurable listening | Extract reading order and keep a copy of the input. |
| Voice features | [ElevenReader](https://elevenlabs.io/docs/help-center/product/mobile-apps/eleven-reader/what-is-eleven-reader), [Speechify podcasts](https://speechify.com/podcasts/) | Expressive voices and access to a recording | Make preview and offline availability obvious. Keep authored text separate from summaries. |
| Library | [Readwise library](https://docs.readwise.io/reader/guides/workflows/library-configuration), [feed](https://docs.readwise.io/reader/docs/faqs/feed), [video](https://docs.readwise.io/reader/docs/faqs/videos) | Distinguish saved content and incoming material. Transcript fragment as a seek target | Keep the file and a single normalized reading layer. Use the same deep position for notes and navigation. |
| Low distraction | [Kindle Assistive Reader](https://digprjsurvey.amazon.com/csad/help/node/TdHCSXXqsdhaVKt3Tc), [ruler](https://digprjsurvey.amazon.com/csad/help/node/GLD8QTCF6CVEPT34) | Readers choose how much context to keep | Let a person move from one word to its full paragraph without restarting. |
| Interaction | [Linear command menu](https://linear.app/changelog/2019-10-07-contextual-command-menu), [selection](https://linear.app/docs/editor), [Spotify keys](https://support.spotify.com/nr/article/keyboard-shortcuts/) | Local actions, selection toolbar and transport keys | Support keyboard control and preserve ordinary text input behavior. |
| Atmosphere | [Endel](https://endel.io/technology), [Brain.fm product tour](https://www.brain.fm/blog/brain-fm-review) | Low-friction session choices, timer, intensity | Offer independent sources and smooth lifecycle transitions. No cognitive outcome promises. |

## Reading speed and comprehension

[Spritz research](https://www.sciencedirect.com/science/article/pii/S0747563214007663) and [Rayner and colleagues](https://journals.sagepub.com/doi/10.1177/1529100615623267) motivate adjustable pacing, easy regression and the option to return to a page. A fixed anchor is a display choice. It should not be sold as proof of comprehension gains. [speedread](https://github.com/pasky/speedread), [rsvp-reading](https://github.com/thomaskolmans/rsvp-reading) and [SPEEEDY](https://github.com/sami-29/speeedy) illustrate practical approaches to word pivots, chunks and testing. Use graphemes, precomputed duration prefix sums, and a fixed left/right arrangement around a center cell. Repeatedly adding a per-word timeout would accumulate lateness. Normalize weights to keep a meaningful target rate.

## The clock is a product decision

[Media time](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/currentTime) is relative to the loaded resource. [requestAnimationFrame](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame) is tied to rendering and can stop in background tabs. Read time on every frame, perform a binary search, and recover from the current media position on return. Preserve pitch on [rate changes](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/preservesPitch). Use [Media Session](https://developer.mozilla.org/en-US/docs/Web/API/MediaSession/setPositionState) where available. Frame-to-clock delay, word boundary accuracy and physical output latency are three different measurements.

Provider-native options include [ElevenLabs character timing](https://elevenlabs.io/docs/api-reference/text-to-speech/stream-with-timestamps), [Google SSML timepoints](https://docs.cloud.google.com/text-to-speech/docs/ssml) and [Azure word boundaries](https://learn.microsoft.com/en-us/javascript/api/microsoft-cognitiveservices-speech-sdk/speechsynthesiswordboundaryeventargs). Keep access optional and avoid requiring a server-held user key. For model evidence see [speech](docs/research/speech.md). For documents, OCR, media and caption authorization see [imports](docs/research/imports.md).

## Client and deployment

[Gnaural Web](https://github.com/Gnaural-Web), [audiojs](https://github.com/audiojs/synth) and [Blanket Web](https://github.com/mkalmousli/blanket-web) illustrate locally generated sound. Two phase-continuous oscillators can be routed to discrete channels. Mix noise separately so a level change can be ramped without restarting speech. [PWA installation](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable) and [caching](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Caching) inform the separation between app shell and large on-demand assets. Use a Chromium desktop shell to reduce differences in speech, parsing, media and Web Audio support across native platforms. Follow the [Electron security checklist](https://www.electronjs.org/docs/latest/tutorial/security). For optional encrypted backups use [Web Crypto](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/deriveKey) with per-export randomness.
