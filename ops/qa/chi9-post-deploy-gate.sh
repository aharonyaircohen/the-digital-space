#!/usr/bin/env bash
# CHI-9 stage 5 post-deploy gate entrypoint (staging only, read-only).
#
# Caller contract:
#   - Target must be staging and BASE_URL must be the exact staging origin.
#   - STAGING_COMMIT_SHA (full 40 hex) is supplied externally after Render GET.
#   - The caller owns the staging/packaging locks (heavy.sh + staging-lock.sh)
#     and the root-owned staging QA credentials sourced from the established
#     env file. This script never prints secrets.
#   - OUT_DIR is an explicit, existing output directory; artifacts are retained.
# Exit: 0 pass, 2 regression/policy refusal, 1 execution/input/integrity failure.
set -euo pipefail

TARGET=${1:-}
OUT_DIR=${2:-}

if [[ "$TARGET" != "staging" ]]; then
  echo "chi9-gate: refused (staging target required)" >&2
  exit 2
fi

BASE_URL=${BASE_URL:-https://course-hub-private-preview.onrender.com}
if [[ "$BASE_URL" != "https://course-hub-private-preview.onrender.com" ]]; then
  echo "chi9-gate: refused (exact staging origin required)" >&2
  exit 2
fi

if [[ ! "${STAGING_COMMIT_SHA:-}" =~ ^[a-f0-9]{40}$ ]]; then
  echo "chi9-gate: refused (full 40-hex STAGING_COMMIT_SHA required)" >&2
  exit 1
fi

if [[ -z "$OUT_DIR" || ! -d "$OUT_DIR" ]]; then
  echo "chi9-gate: refused (explicit existing output directory required)" >&2
  exit 1
fi

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
BASELINE_POINTER=${BASELINE_POINTER:-/srv/ops/qa/baselines/chi-9/current.json}

# Follow the QA package's established stdout/stderr sanitizer boundary.
if [[ ${QA_SANITIZER_SHELL:-} != "${BASH_SOURCE[0]}" ]]; then
  QA_SANITIZER_SHELL="${BASH_SOURCE[0]}" node "$SCRIPT_DIR/log-sanitizer.cjs" --run bash "${BASH_SOURCE[0]}" "$@"
  exit $?
fi

# Shared-shell regression is mandatory in the fixed staging gate. The caller supplies
# learner3 credentials as SHELL_TEST_USER_EMAIL / SHELL_TEST_USER_PASSWORD.
BASE_URL="$BASE_URL" OUT_DIR="$OUT_DIR" timeout 600 node "$SCRIPT_DIR/site-shell.cjs"

exec node "$SCRIPT_DIR/chi9-post-deploy-gate.cjs" \
  --target staging \
  --baseUrl "$BASE_URL" \
  --outDir "$OUT_DIR" \
  --baseline-pointer "$BASELINE_POINTER" \
  --allowlist "${ALLOWLIST_PATH:-$SCRIPT_DIR/chi9-visual-allowlist.json}" \
  --known-debt "${KNOWN_DEBT_PATH:-$SCRIPT_DIR/chi9-axe-known-debt.json}"
