#!/bin/bash
# Sanitized read-only staging admin accessibility QA (axe 4.14.1, WCAG 2.0/2.1/2.2 A/AA + best-practice).
qa_sanitizer="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/log-sanitizer.cjs"
if [[ ${QA_SANITIZER_SHELL:-} != "${BASH_SOURCE[0]}" ]]; then
  QA_SANITIZER_SHELL="${BASH_SOURCE[0]}" node "$qa_sanitizer" --run bash "${BASH_SOURCE[0]}" "$@"
  exit $?
fi
set -euo pipefail
base_url=${1:-${BASE_URL:-}} out=${2:-${OUT_DIR:-}}
if [[ -z $base_url || -z $out ]]; then
  echo 'Expected base URL and output directory (args or BASE_URL/OUT_DIR)' >&2
  exit 2
fi
mkdir -p "$out"
if [[ ${CHI9_ADMIN_A11Y_LOCKED:-} != 1 ]]; then
  rc=0
  CHI9_ADMIN_A11Y_LOCKED=1 flock -w 3600 /run/lock/vps-backup-packaging.lock bash "$0" "$@" || rc=$?
  printf 'exit=%s result=admin accessibility axe QA complete\n' "$rc" | node "$qa_sanitizer" --text > "$out/browser.status"
  exit "$rc"
fi
clock_local=$(TZ=Asia/Jerusalem date +%H%M)
[[ $clock_local < 0342 || $clock_local > 0430 ]] || exit 3
. /root/.codex/node-env.sh
export NEXT_TELEMETRY_DISABLED=1
export NODE_PATH="/srv/ops/qa/node_modules${NODE_PATH:+:$NODE_PATH}"
export PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers
node "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/chi9-admin-accessibility.cjs" "$base_url" "$out"
