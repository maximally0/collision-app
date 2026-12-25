# Self-host Collision with Docker

Collision serves the same website and reader from a single static HTTP origin. The server does not store books or API keys, and has no database or server account. Documents, preferences, generated audio and progress live in each browser profile. Backing up the container does not back up those profiles.

## Run the downloadable image

For a Linux AMD64 Docker engine, download `Collision-1.0.0-docker-amd64.tar.gz` and `SHA256SUMS.txt` from the [versioned release](https://github.com/maximally0/collision-app/releases/tag/v1.0.0). Check the SHA-256 as described in [installation](INSTALL.md#check-a-download), then run

```sh
docker image load -i Collision-1.0.0-docker-amd64.tar.gz
docker run --rm -p 127.0.0.1:8080:8080 collision:1.0.0
```

Open [the site](http://localhost:8080/) or [the reader](http://localhost:8080/app/). Press Ctrl+C to stop the process. This archive can be loaded on a disconnected host with Docker already installed. Its tag is `collision:1.0.0`, independent of the registry’s access settings. Docker Desktop users should select Linux containers.

## Build from a source checkout

```sh
git clone https://github.com/maximally0/collision-app.git
cd collision-app
git checkout v1.0.0
docker compose up --build -d
docker compose ps
```

The first source build needs internet access for the pinned base images, npm packages and speech and transcription assets. The app verifies model downloads before bundling them. Allow room for several hundred megabytes of assets plus npm and Docker build layers. The image is built for the active Docker target architecture. The release workflow verifies linux/amd64.

If Compose is unavailable

```sh
docker build -t collision:local .
docker run --rm --read-only --tmpfs /tmp:rw,nosuid,nodev,noexec,size=64m \
  --security-opt no-new-privileges --cap-drop ALL \
  -p 127.0.0.1:8080:8080 collision:local
```

When using Compose, `docker compose down` stops the service. To update, first export any important client libraries, check out the desired version and repeat `docker compose up --build -d`. Keep the browser origin stable across upgrades.

## How the image works

- A pinned Node 24 build stage runs `npm ci`, prepares locally served models and workers, then compiles the application. It sets `ONNXRUNTIME_NODE_INSTALL=skip` to avoid an optional server-side CUDA download. Browser inference still includes WASM and WebGPU support. A second pinned Alpine Nginx stage contains the resulting static files and license. Inspect [Dockerfile](../Dockerfile) and [.dockerignore](../.dockerignore).
- The runtime uses the unprivileged `nginx` user on port 8080. The [Compose configuration](../compose.yaml) binds loopback only, drops Linux capabilities and places temporary files on a small memory-backed filesystem. No writable volume is required.
- [Nginx](../docker/nginx.conf) disables access logging and serves app assets with explicit WASM, JavaScript, font and manifest MIME types. Fingerprinted resources have long cache lifetimes. Other files revalidate. Unknown routes return 404, including missing workers or models.
- A health check requests `/app/` inside the container. Verify externally with `curl -fsSI http://localhost:8080/app/`. Use `docker compose logs collision` for startup problems. A healthy HTTP response alone does not exercise audio, model inference or a full reading session.
- To verify the complete model pack, run `node desktop/tools/check-models.mjs http://127.0.0.1:8080` from a checkout matching the running release. It downloads the speech, recognition and runtime parts from the given host and checks their size and SHA-256 digests. This transfers around 256 MB for version 1.0.0. The test accepts an HTTPS deployment URL too.
- The service does not proxy URLs or bypass access controls. Remote imports still require browser-permitted access. Optional online integrations communicate from the user's browser to the chosen endpoint. Do not put private credentials in the image.

## Serving other devices

Use a dedicated HTTPS hostname at the **origin root** and reverse-proxy to port 8080 on the local host. Preserve the origin’s content types, cache headers, byte ranges, Content Security Policy, Cross-Origin-Opener-Policy and Cross-Origin-Embedder-Policy. Avoid rewriting unknown URLs to a landing page. A typical private Caddy setup, with the domain replaced by your own, is

```caddyfile
reader.example.org {
    reverse_proxy 127.0.0.1:8080
}
```

Configure DNS, TLS and any access policy at the proxy. Collision does not implement server authentication. Plain HTTP on a remote IP can prevent service workers, microphone-independent Web Audio features and other secure-context APIs from working. An HTTPS browser origin and an HTTP origin have separate storage. The host, scheme and port must remain the same to see the existing library.

## Registry

The release workflow also pushes the tested archive to `ghcr.io/maximally0/collision-app:1.0.0` on a matching version tag. GitHub packages can have a different [visibility setting](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility) from the source repository. Use the downloadable Docker archive or build from source if your registry access is restricted.
