# Desktop and release engineering

Read [installation](INSTALL.md) for end-user guidance and [self-hosting](SELF_HOSTING.md) for Docker. The release pipeline is [distribution.yml](../.github/workflows/distribution.yml). A named target below is a build configuration. The release page and [test report](../TEST_REPORT.md) identify the versions actually built and tested.

## Why this desktop stack

We evaluated [Tauri’s WebView model](https://v2.tauri.app/reference/webview-versions/) and [Electron](https://www.electronjs.org/docs/latest/tutorial/sandbox). Tauri can reduce download size, with WebView2 on Windows and different WebKit hosts on Linux and macOS. A shared Chromium version gives the speech engine, Web Audio, workers, document extraction, IndexedDB and WASM a consistent execution environment. Collision accepts the larger Electron download and the responsibility to ship Chromium updates. The desktop process contains no speech keys, machine learning services or persistent HTTP listener.

[Electron Builder](https://www.electron.build/v26/docs/architecture/) creates the target-specific packages. The root lockfile captures the web build and a [separate lockfile](../desktop/package-lock.json) captures packaging dependencies. The native app bundles a copy of the compiled `dist/` tree in `app.asar`. The app starts at `collision://app/app/`, preserving the web build's root-relative URLs. Its custom origin is local to the Electron session. There is no OS protocol registration.

## Development

Use Node 24 with npm, Git and a native host for each target. The first build downloads model weights, the local browser runtime and platform packaging tools. Source and package outputs can use several gigabytes of disk.

```sh
# From the repository root
npm ci
npm run build
cd desktop
npm ci
npm test
npm start
```

The development launcher uses the compiled site. Rebuild the web output after changing UI code. Use `npm run compile` from the root if all generated assets are already prepared. On headless Linux prefix Electron runs with `xvfb-run -a`. The first development launch may fetch Electron from the release server.

Run these checks from `desktop/` after compiling the site.

- `npm run smoke -- --dev` starts the reader with a fresh temporary profile and blocks external requests. It verifies the native origin, local worker, importer, storage, audio decoding and other browser features used by Collision.
- `npm run test:picker` uses Playwright with a hidden development window. It drives both native menu choices, checks that the file selection exposes no raw filesystem path, imports a supplied text passage and reopens it from local storage.
- `npm run test:reader` extends the file check with real on-device narration, a speed change, word seeking, pause and resume, switching across all four reading views and restoring progress after reload. It checks the exported source against the original bytes, switches voices and validates the exported WAV header and size. The test host mutes audio output and blocks HTTP and HTTPS requests. This tests playback state without measuring acoustic timing.

### Native packaging

Run one of the following from `desktop/`. The icons are derived from [public/icon.svg](../public/icon.svg) at build time. Generated icons go to `.cache/delivery/icons/`. The developer package scripts do no publishing.

| Host | Command | Products |
| --- | --- | --- |
| Windows x64 | `npm run pack -- --win nsis msi --x64` | Interactive per-user EXE and MSI |
| Windows ARM64 or Windows x64 | `npm run pack -- --win nsis --arm64` | ARM64 payload in an EXE installer |
| Apple Silicon | `npm run pack -- --mac dmg --arm64` | ARM64 DMG |
| Intel Mac | `npm run pack -- --mac dmg --x64` | x64 DMG |
| Linux x64 | `npm run pack -- --linux deb rpm AppImage --x64` | DEB, RPM and AppImage |

The Linux runner installs RPM, rpm2cpio, cpio, fakeroot, libopenjp2-tools, GTK, NSS, GBM, ALSA, Xvfb and xauth. See the workflow for the Ubuntu package names. The official [multi-platform builder guidance](https://www.electron.build/v26/docs/features/multi-platform-build/) describes platform prerequisites. The Windows MSI uses an embedded MSZIP cabinet. NSIS and MSI use the same application identifier. Avoid installing both on the same profile. Apple Silicon and Intel disk images are built on separate matching machines.

Outputs appear in `artifacts/desktop/`. Run `npm run test:payload` from `desktop/` on the target machine to inspect the final executable flags, embedded licenses and package metadata. This check reconstructs and verifies SHA-256 digests for the speech catalogue, both ONNX Runtime builds and each speech recognition resource inside the application. On Windows it also checks the inner executable's CPU architecture. On an x64 Windows machine, use `node tools/check-payload.mjs ../artifacts/desktop arm64` for cross-built ARM64 payloads. CI sets `ELECTRON_BUILDER_COMPRESSION_LEVEL=3` to limit 7-Zip build time.

Run `npm run smoke` from `desktop/` on the target machine. To check an explicit binary, run `node tools/smoke.mjs --executable=/absolute/path/to/binary`. This command launches a hidden test window and a fresh, isolated profile. It removes that profile when finished. Do not use an existing library as a test folder.

### Desktop boundaries and UI contract

- The renderer has no Node integration, preload, webview or unrestricted IPC. [main.cjs](../desktop/main.cjs) enables the Chromium sandbox, restricts top-level navigation, rejects unexpected windows and grants a narrow set of permissions to the reader only. Clipboard reads require a per-request dialog. Outbound links use the default browser. External HTTPS links outside the repository require confirmation.
- [protocol.cjs](../desktop/protocol.cjs) confines paths to the packaged site. It resolves canonical file paths, serves only regular files over GET or HEAD, supports single-range media seeks, and supplies MIME, CSP, COOP and COEP headers. Network requests remain subject to ordinary browser access controls. External scripts, remote image embeds and streamed third-party media sources are disallowed. Network integrations fetch through the app's explicit workflows.
- No background server or updater is started. Desktop service workers are disabled, since the licensed application assets already ship locally. The browser-based storage layer keeps its data under Electron's user profile. The sandbox is mandatory. An AppImage on a system without suitable Linux user namespaces may fail to start. Use a supported package or the web app.
- **Open document** is Ctrl+O on Windows/Linux and Command+O on macOS. It invokes `showPicker()` on the single `input#collision-open-local[type=file]` element under an explicit user gesture. That input must remain mounted in both library and reader views, use the shared importer's `ACCEPT` filter and clear its value after each selection. Selection hands a browser `File` to the normal importer. No raw system path or general file-reading capability is exposed. Cancelling leaves the library unchanged.
- **Import** is Ctrl+Shift+O or Command+Shift+O. It dispatches the payload-free `collision:import` browser event to the trusted reader. The native menu can be revealed with Alt on Windows/Linux. The library root and the import control expose `data-testid="library"` and `data-testid="import"` respectively for smoke checks. File drops continue through the shared web application.
- [Electron security guidance](https://www.electronjs.org/docs/latest/tutorial/security) and [fuses](https://www.electronjs.org/docs/latest/tutorial/fuses) inform these controls. The packaged executable disables using Electron as Node, Node options, Node CLI inspection and extra file-protocol privileges. It requires an ASAR app and enables embedded ASAR integrity validation on supported Windows and macOS hosts.

## Validation stages

1. The workflow builds the shared web app once on Linux, including pinned speech and recognition resources. It transfers that compiled output to the five native hosts. The [standard GitHub runner labels](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) select Windows x64, Windows ARM64, Intel Mac, Apple Silicon and Linux x64.
2. Each host uses the desktop npm lock, runs Node tests, checks release file names and signatures, then launches software from the packaged payload. The Windows VM installs the EXE silently and uses Windows Installer administrative extraction for the MSI. The Mac mounts the image read-only, checks architecture and signature integrity, then starts the app. Linux checks the DEB and RPM metadata, extracts each package and starts the payload under a virtual display. The AppImage test exercises the extracted launcher. These checks do not establish that arbitrary OS versions, driver configurations, physical audio devices, Gatekeeper or SmartScreen will accept the software.
3. [The native smoke test](../desktop/native-smoke.cjs) runs with HTTP and HTTPS blocked. Checks cover the library and importer, native file picker input, private origin, cross-origin isolation, renderer isolation, temporary IndexedDB and local storage, service worker absence, FLAC narration decoding, Web Audio and Worker support, WASM validation, speech recognition and runtime parts, streaming and byte ranges. No external media or personal content is required. Playback quality and acoustic latency require separate tests.
4. The Docker job independently builds from source, saves a compressed image, reloads it, verifies Nginx configuration, runs it as a non-root user with a read-only filesystem and checks routes, byte ranges and MIME types. Chrome verifies the displayed release targets, opens the importer, waits for the service worker, checks every required cache entry, and reloads the reader and a narration sample offline. To run that check against a live HTTPS deployment, use `node desktop/tools/site-smoke.mjs https://your-host.example` with the root npm dependencies and Chrome installed.
5. [Artifact validation](../desktop/tools/artifacts.mjs) checks the expected set, minimum sizes and magic bytes before computing SHA-256 via streaming reads. The release job checks the digests again against the downloaded artifacts. For a manual verification place the nine payload files in `artifacts/release/` and run `node desktop/tools/verify.mjs all` from the repository root. This emits `SHA256SUMS.txt`. Keep the folder free of unrelated files.

## Release procedure

1. Update both package versions and npm lockfile metadata together. Refresh links, [release notes](../RELEASE_NOTES.md), tests and the feature matrix. Keep passwords, developer certificates, API keys and user libraries out of the repository and build context.
2. Run **Desktop and container releases** with **Run workflow** on the candidate branch. With GitHub CLI this is `gh workflow run distribution.yml --ref main`. A manual dispatch stops after checksums. Inspect the six `binary-*` artifact groups and `verified-checksums`. Fix any failed target before tagging. CI artifacts expire after three days.
3. Once approved, push a version tag matching both manifests, for example `v1.0.0`. The tag pipeline rebuilds everything and publishes only after all native and container checks pass. It creates one GitHub release containing eight native files, the Docker image archive and `SHA256SUMS.txt`. An independent follow-on job pushes the very same Docker image under a versioned tag on GHCR.
4. Verify the public release without credentials. Check every link, its content type, byte size and checksum. If the registry remains private, the downloadable Docker image works independently. Do not overwrite a published version. Fix defects in a new patch release. For rollback, retain the prior versioned release and use its matching source, image and checksums together.

Build jobs have read-only repository access. Only the release job requests write access to release assets. Only the registry job requests package-write permission. The workflow uses GitHub's short-lived job token, pins first-party actions to commit hashes and does not require permanent deployment credentials. Publishing the public website is a separate deployment.

## Signing and maintenance

Default Windows packages are unsigned. The macOS package uses an ad-hoc app signature with no Developer ID or notarization. The [macOS builder reference](https://www.electron.build/v26/docs/mac/) explains the distinction. For an independently signed distribution, provision certificates in a private signing environment, set the builder's Windows signing configuration or macOS CSC and notarization variables, and verify the resulting identity and notarization before changing public claims. Never store credentials in either package manifest. Rotate the Electron and build-tool pins when security updates arrive, audit both lockfiles, and rerun native and offline tests after a runtime upgrade.
