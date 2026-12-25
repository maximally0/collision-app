# Collision

**Read at your own rhythm.** Read the page, follow a single anchored word or listen with your eyes closed. Switch views without losing your place.

![Collision's library on a wide screen](public/demo/library-1440.webp)

This is the working source for Collision. Native release builds are undergoing verification. See [installation](docs/INSTALL.md), [self-hosting](docs/SELF_HOSTING.md) and [desktop distribution](docs/DISTRIBUTION.md).

## Start locally

Use Node.js 24 and npm. The initial model setup needs internet access. Weights are downloaded from the pinned sources in the preparation scripts and checked locally. Allow at least 2 GB free for the web project and several additional gigabytes for desktop packaging.

```sh
git clone https://github.com/maximally0/collision-app.git
cd collision-app
npm ci
npm run build
npm run preview
```

Open the printed localhost address for the interactive demo or append `/app/` for the library. For development, run `npm run dev` after setting up assets. Production builds enable the service worker. Run `npm test` for the unit suites and `npm run check` to type-check.

## Inside Collision

- One shared reading position across the full page, speed reader, audio player and original source.
- Word boundaries from neural narration, synthesized speech or the timing in your own transcript. Interpolated cues carry lower confidence.
- 30 local voices. The web app downloads model packs on demand. [Speech engines and measurements](docs/SPEECH.md).
- Adjustable stereo beats, three noise colors, five original audio loops and saved environments.
- A local library with collections, notes, favorites, bookmarks, reading queue, portable backups and opt-in encrypted WebDAV sync.
- A browser-based [article clipper](docs/CLIPPER.md). Use only material you have permission to process.

The reader works without an account or an LLM. Remote URLs, cloud voices, WebDAV and local model servers are optional. See [research](RESEARCH.md) and the [feature matrix](FEATURE_PARITY.md) for scope and trade-offs.

## License

Collision code is released under [GPL-3.0-or-later](LICENSE). Third-party components, models and book texts retain their respective licenses and notices.
