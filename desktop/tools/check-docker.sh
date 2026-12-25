#!/usr/bin/env bash
set -euo pipefail
version=$(node -p "require('./package.json').version")
mkdir -p artifacts/docker
image="collision:$version"
archive="artifacts/docker/Collision-$version-docker-amd64.tar.gz"
docker compose config -q
docker build --platform=linux/amd64 --tag "$image" .
docker image save "$image" | gzip -1 > "$archive"
docker image load -i "$archive"
docker run --rm "$image" -t
container=$(docker run -d --read-only --tmpfs /tmp:rw,nosuid,nodev,noexec,size=64m \
  --security-opt no-new-privileges --cap-drop ALL -p 127.0.0.1:8080:8080 "$image")
trap 'docker logs "$container"; docker stop "$container"' EXIT
base=http://127.0.0.1:8080
curl --retry 10 --retry-connrefused --retry-delay 1 -fsS "$base/" -o /dev/null
curl -fsS "$base/app/" -o /dev/null
test "$(curl -s -o /dev/null -w '%{http_code}' "$base/app")" = 308
test "$(curl -s -o /dev/null -w '%{http_code}' "$base/absent.wasm")" = 404
test "$(curl -s -o /dev/null -w '%{http_code}' -H 'Range: bytes=0-7' "$base/speech/phonemes/espeak-ng.wasm")" = 206
test "$(curl -s -o /dev/null -w '%{http_code}' -H 'Range: bytes=0-3' "$base/narration/preview-af_msa.flac")" = 206
test "$(curl -s -o /dev/null -w '%{content_type}' "$base/speech/phonemes/espeak-ng.wasm")" = 'application/wasm'
test "$(curl -s -o /dev/null -w '%{content_type}' "$base/ingest/pdf/pdf.worker.min.mjs")" = 'text/javascript'
node desktop/tools/verify.mjs docker-amd64 artifacts/docker
node desktop/tools/check-models.mjs "$base"
node desktop/tools/site-smoke.mjs "$base"
