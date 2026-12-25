#!/usr/bin/env bash
# Verify the actual disk image and launch its mounted app on the matching CPU.
set -euo pipefail
version=$(node -p "require('./desktop/package.json').version")
arch=$(node -p "process.arch")
image="artifacts/desktop/Collision-$version-macos-$arch.dmg"
mountdir=$(mktemp -d)
hdiutil verify "$image"
hdiutil attach -quiet -readonly -nobrowse -mountpoint "$mountdir" "$image"
trap 'hdiutil detach -quiet "$mountdir"' EXIT
bundle="$mountdir/Collision.app"
binary="$bundle/Contents/MacOS/Collision"
expected="$arch"
if [[ "$arch" == x64 ]]; then expected=x86_64; fi
actual=$(lipo -archs "$binary")
if [[ "$actual" != "$expected" ]]; then
  echo "Expected $expected, got $actual in mounted Collision.app" >&2
  exit 1
fi
echo "Verified mounted application architecture $actual"
codesign --verify --deep --strict --verbose=2 "$bundle"
node desktop/tools/smoke.mjs "--executable=$binary"
