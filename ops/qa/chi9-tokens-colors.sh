#!/bin/bash
# Capture all child diagnostics before they reach a terminal or redirected log.
qa_sanitizer="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/log-sanitizer.cjs"
if [[ ${QA_SANITIZER_SHELL:-} != "${BASH_SOURCE[0]}" ]]; then
  QA_SANITIZER_SHELL="${BASH_SOURCE[0]}" node "$qa_sanitizer" --run bash "${BASH_SOURCE[0]}" "$@"
  exit $?
fi
# Offline QA entrypoint: base tokens, base design, repository root, output directory.
set -uo pipefail
if [[ $# != 4 ]]; then
  echo 'Expected base tokens, base design, repository root, output directory' >&2
  exit 2
fi
base_tokens=$1 base_design=$2 repo=$3 out=$4
mkdir -p "$out"
if [[ ${CHI9_COLORS_LOCKED:-} != 1 ]]; then
  CHI9_COLORS_LOCKED=1 flock -w 3600 /run/lock/vps-backup-packaging.lock bash "$0" "$@"
  rc=$?
  printf 'exit=%s result=offline hero, results, practice, journey, guide/FAQ details/share/footer and chrome/state browser QA completed\n' "$rc" | node "$qa_sanitizer" --text > "$out/browser.status"
  exit "$rc"
fi
clock_local=$(TZ=Asia/Jerusalem date +%H%M)
[[ $clock_local < 0345 || $clock_local > 0430 ]] || exit 3
export NODE_PATH=/srv/ops/qa/node_modules
export PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers
node "$repo/ops/qa/chi9-hero-colors.cjs" "$base_tokens" "$base_design" "$repo" "$out/hero" > "$out/hero.log" 2>&1 || exit $?
node "$repo/ops/qa/chi9-hero-colors.cjs" "$base_tokens" "$base_design" "$repo" "$out/results" "$repo/ops/qa/chi9-results-fixture.html" > "$out/results.log" 2>&1 || exit $?
node "$repo/ops/qa/chi9-hero-colors.cjs" "$base_tokens" "$base_design" "$repo" "$out/practice" "$repo/ops/qa/chi9-practice-fixture.html" > "$out/practice.log" 2>&1 || exit $?
node "$repo/ops/qa/chi9-hero-colors.cjs" "$base_tokens" "$base_design" "$repo" "$out/journey" "$repo/ops/qa/chi9-journey-fixture.html" > "$out/journey.log" 2>&1 || exit $?
node "$repo/ops/qa/chi9-hero-colors.cjs" "$base_tokens" "$base_design" "$repo" "$out/guide-faq" "$repo/ops/qa/chi9-guide-faq-fixture.html" > "$out/guide-faq.log" 2>&1 || exit $?
node "$repo/ops/qa/chi9-hero-colors.cjs" "$base_tokens" "$base_design" "$repo" "$out/details" "$repo/ops/qa/chi9-details-fixture.html" > "$out/details.log" 2>&1 || exit $?
node "$repo/ops/qa/chi9-hero-colors.cjs" "$base_tokens" "$base_design" "$repo" "$out/chrome" "$repo/ops/qa/chi9-chrome-fixture.html" > "$out/chrome.log" 2>&1 || exit $?
node "$repo/ops/qa/chi9-hero-colors.cjs" "$base_tokens" "$base_design" "$repo" "$out/consent" "$repo/ops/qa/chi9-chrome-fixture.html" "$repo/public/courses/masa-banishima/consent.css" > "$out/consent.log" 2>&1
