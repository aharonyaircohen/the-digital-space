#!/bin/bash
# Capture all child diagnostics before they reach a terminal or redirected log.
qa_sanitizer="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/log-sanitizer.cjs"
if [[ ${QA_SANITIZER_SHELL:-} != "${BASH_SOURCE[0]}" ]]; then
  QA_SANITIZER_SHELL="${BASH_SOURCE[0]}" node "$qa_sanitizer" --run bash "${BASH_SOURCE[0]}" "$@"
  exit $?
fi
# Offline QA: repository, inventoried baseline directory, output directory.
set -euo pipefail
repo=$1 base=$2 out=$3
mkdir -p "$out"
if [[ ${CHI9_ART_LOCKED:-} != 1 ]]; then
  rc=0
  CHI9_ART_LOCKED=1 flock -w 3600 /run/lock/vps-backup-packaging.lock bash "$0" "$@" || rc=$?
  printf 'exit=%s result=offline learner artwork comparison complete\n' "$rc" | node "$qa_sanitizer" --text > "$out/browser.status"
  exit "$rc"
fi
clock_local=$(TZ=Asia/Jerusalem date +%H%M)
[[ $clock_local < 0345 || $clock_local > 0430 ]] || exit 3
. /root/.codex/node-env.sh
export NEXT_TELEMETRY_DISABLED=1 NODE_PATH="$repo/node_modules:/srv/ops/qa/node_modules"
export PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers
node "$repo/ops/qa/chi9-learner-art-render.cjs" "$repo" "$base" "$out" "${4:-}"
node "$repo/ops/qa/chi9-hero-colors.cjs" "$base/app/tokens.css" "$base/public/courses/masa-banishima/design.css" "$repo" "$out" "$out/migrated-fixture.html" '' "$out/base-fixture.html"
