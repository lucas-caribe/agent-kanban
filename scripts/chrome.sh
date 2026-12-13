# shellcheck shell=bash
# Sourced by preview.sh and store-images.sh: finds a Chromium to shoot local pages with.
# preview.sh hands it to Playwright core as the executable.
# PREVIEW_CHROME wins, then Playwright's headless shell, then chromium or Chrome on PATH.

find_chrome() {
  local c
  if [[ -n ${PREVIEW_CHROME:-} ]]; then
    echo "$PREVIEW_CHROME"
    return
  fi
  for c in "$HOME"/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell; do
    [[ -x $c ]] && { echo "$c"; return; }
  done
  for c in chromium chromium-browser google-chrome google-chrome-stable; do
    command -v "$c" && return
  done
  return 1
}
