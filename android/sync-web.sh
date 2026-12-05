#!/usr/bin/env bash
# Copy the web build into the Android app's assets so there is a single source of truth.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
dest="$root/android/app/src/main/assets/www"

rm -rf "$dest"
mkdir -p "$dest"
cp "$root/index.html" "$dest/index.html"
cp -r "$root/assets" "$dest/assets"

echo "Synced web build into $dest"
