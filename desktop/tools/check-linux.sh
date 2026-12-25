#!/usr/bin/env bash
# Exercise each release payload without installing packages on the host.
set -euo pipefail
version=$(node -p "require('./desktop/package.json').version")
prefix="$PWD/artifacts/desktop/Collision-$version-linux-x64"
testdir=$(mktemp -d)
mkdir "$testdir/rpm" "$testdir/deb" "$testdir/appimage"
dpkg-deb --info "$prefix.deb"
test "$(dpkg-deb --field "$prefix.deb" Architecture)" = amd64
dpkg-deb --extract "$prefix.deb" "$testdir/deb"
rpm --query --info --package "$prefix.rpm"
test "$(rpm --query --package --queryformat '%{ARCH}' "$prefix.rpm")" = x86_64
(cd "$testdir/rpm" && rpm2cpio "$prefix.rpm" | cpio --quiet -id --no-absolute-filenames)
chmod +x "$prefix.AppImage"
(cd "$testdir/appimage" && "$prefix.AppImage" --appimage-extract > /dev/null)

for type in deb rpm appimage; do
  binary=$(find "$testdir/$type" -type f -name collision -print -quit)
  if [[ "$type" == appimage ]]; then binary="$testdir/appimage/squashfs-root/AppRun"; fi
  test -x "$binary"
  echo "Testing $type executable"
  xvfb-run -a node desktop/tools/smoke.mjs "--executable=$binary"
done
