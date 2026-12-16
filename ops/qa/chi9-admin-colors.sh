#!/bin/bash
# Sanitized offline actual-component QA; repo, base source directory, output directory.
qa_sanitizer="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/log-sanitizer.cjs"
if [[ ${QA_SANITIZER_SHELL:-} != "${BASH_SOURCE[0]}" ]]; then
  QA_SANITIZER_SHELL="${BASH_SOURCE[0]}" node "$qa_sanitizer" --run bash "${BASH_SOURCE[0]}" "$@"
  exit $?
fi
set -euo pipefail
repo=$1 base=$2 out=$3
mkdir -p "$out"
if [[ ${CHI9_ADMIN_LOCKED:-} != 1 ]]; then
  rc=0
  CHI9_ADMIN_LOCKED=1 flock -w 3600 /run/lock/vps-backup-packaging.lock bash "$0" "$@" || rc=$?
  printf 'exit=%s result=offline admin comparison complete\n' "$rc" | node "$qa_sanitizer" --text > "$out/browser.status"
  exit "$rc"
fi
clock_local=$(TZ=Asia/Jerusalem date +%H%M)
[[ $clock_local < 0342 || $clock_local > 0430 ]] || exit 3
. /root/.codex/node-env.sh
export NEXT_TELEMETRY_DISABLED=1 NODE_PATH="$repo/node_modules:/srv/ops/qa/node_modules"
export PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers
node "$repo/ops/qa/chi9-admin-colors.cjs" "$repo" "$base" "$out"
