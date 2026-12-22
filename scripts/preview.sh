#!/usr/bin/env bash
# Renders every page state with the real markup and stylesheet, shoots each one with a single Chromium
# driven by Playwright core, and checks its layout (scripts/preview/layout.ts) and its contrast
# (scripts/preview/contrast.ts): text with axe-core, and icons, status marks, switches, a saving
# card's border, pressed toggles, focus rings and placeholders by measure (not text field borders:
# each field is known by its label, placeholder, icon or button, so its border is decoration under
# WCAG 1.4.11).
# Usage: scripts/preview.sh [name-filter]   (npm run preview [name-filter])
# The PNGs go to .preview/ at the repo root. Each path is printed with the layout and contrast
# problems found in that page below it, then a summary line. Exit status 1 when any page has a
# problem. The pages the shots are taken from are built in .preview/pages/, which is removed on exit.
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
out="$repo/.preview"
pages="$out/pages"
filter=${1:-}

# shellcheck source=scripts/chrome.sh
source "$repo/scripts/chrome.sh"

chrome=$(find_chrome) || {
  echo "preview: no Chromium found. Set PREVIEW_CHROME to one, or install Playwright's headless shell (npx playwright install chromium-headless-shell) or chromium. A snap Chromium cannot read the hidden $out folder: use another build or set PREVIEW_CHROME." >&2
  exit 1
}

# Playwright opens the browser by its file path, and the node step below runs from the repo root:
# resolve a command name on PATH, or a path relative to the caller's folder, to an absolute path.
exe=$(command -v "$chrome") || {
  echo "preview: $chrome is not an executable file. Set PREVIEW_CHROME to one." >&2
  exit 1
}
[[ $exe == /* ]] || exe="$PWD/$exe"

rm -rf "$out"
mkdir -p "$out"
trap 'rm -rf "$pages"' EXIT
# From the repo root, so the loader path is relative and safe in a checkout path holding `#`.
cd "$repo"
node --experimental-strip-types --no-warnings --import ./scripts/preview/register.mjs \
  scripts/preview/shoot.mjs "$out" "$exe" "$filter"
