#!/usr/bin/env bash
# Draws the store images (images/<name>.webp, 1600x1000) from the plugin's real pages: one HTML frame
# per image holds the headline and any mock chat or terminal, and shows the plugin's panels from
# scripts/preview/pages.ts, with the stylesheets of ui/. The demo board comes from the real kanban CLI, run in a
# throwaway home. Each frame is screenshotted with the Chromium that scripts/chrome.sh finds, and
# ImageMagick's `convert` writes the WebP.
# Usage: scripts/store-images.sh [name-filter]   (npm run store-images [name-filter])
# The frames are built in .store-images/, which is removed on exit.
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
work="$repo/.store-images"
filter=${1:-}

# shellcheck source=scripts/chrome.sh
source "$repo/scripts/chrome.sh"

chrome=$(find_chrome) || {
  echo "store-images: no Chromium found. Set PREVIEW_CHROME to one, or install Playwright's headless shell (npx playwright install chromium-headless-shell) or chromium. A snap Chromium cannot read the hidden $work folder: use another build or set PREVIEW_CHROME." >&2
  exit 1
}
command -v convert >/dev/null || {
  echo "store-images: ImageMagick's convert is needed to write the WebP files." >&2
  exit 1
}

rm -rf "$work"
mkdir -p "$work"
trap 'rm -rf "$work"' EXIT
# From the repo root, so the loader path is relative and safe in a checkout path holding `#`.
(
  cd "$repo"
  node --experimental-strip-types --no-warnings --import ./scripts/preview/register.mjs \
    scripts/store-images/build.mjs "$work" "$filter"
)

while read -r name url; do
  # --no-sandbox: unprivileged user namespaces may be off. The browser only opens the local
  # frames written above. The shot is taken at twice the size and scaled down, which keeps the
  # panels' text sharp at their own scales; unhinted glyphs keep the letter spacing even.
  "$chrome" --headless --no-sandbox --hide-scrollbars --force-device-scale-factor=2 \
    --font-render-hinting=none --virtual-time-budget=3000 --window-size=1600,1000 \
    --screenshot="$work/$name.png" "$url" >/dev/null 2>&1
  convert "$work/$name.png" -filter Lanczos -resize 1600x1000 -define webp:method=6 -quality 82 \
    "$repo/images/$name.webp"
  echo "$repo/images/$name.webp"
done <"$work/frames.txt"
