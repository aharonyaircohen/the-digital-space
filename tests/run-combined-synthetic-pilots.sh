#!/usr/bin/env bash
# Local only; caller provides Node + npm-ci dependencies, PG16, and pinned Playwright+Chromium.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
[[ -z "${RENDER:-}${PAYLOAD_RENDER_STAGING:-}${CI_DEPLOY:-}" ]]
: "${PG_BIN:?Set PG_BIN to local PostgreSQL executables}"
: "${PROOF_BROWSER:?Set PROOF_BROWSER to the local Chromium executable}"
test -x "$PG_BIN/initdb"
test -x "$PROOF_BROWSER"
expected='41dc7b1d5ba55b5a783ef029df7a8f61eb22e124'
test "$(git rev-parse HEAD^)" = '5ac5b03a4bea6123940b421ec4c7c8146996706c'
test "$(git rev-parse HEAD^^)" = 'bce61de2306f3d03535144b141efe368718075c5'
test "$(git rev-parse HEAD^^^)" = '74f9687f1cceddf1c639715428a713204397e918'
test "$(git rev-parse HEAD^^^^)" = '6cee45d245d610b39f53fcb436b5c7fa77efe541'
test "$(git rev-parse HEAD^^^^^)" = "$expected"
test -z "$(git status --porcelain --untracked-files=no)"
git diff --exit-code "$expected" HEAD -- app auth collections migrations payload.config.ts staging
unset SURVEY_NATIVE_LOCAL_PROOF SURVEY_NATIVE_ADMIN_PROOF PROGRESS_NATIVE_LOCAL_PROOF
exec_phase() {
  local script="$1" mode="$2" port="$3" db_port="$4"
  printf 'COMBINED_PHASE %s %s %s app=%s fixture=%s\n' "$(date -u +%FT%TZ)" "$script" "$mode" "$expected" "$(git rev-parse HEAD)"
  # Each runner independently starts a fresh randomly named synthetic database on loopback.
  PROOF_APP_PORT="$port" PROOF_PG_PORT="$db_port" timeout 210s bash "tests/$script" "$mode"
}
# OFF first, then reciprocal synthetic opt-ins, never both feature families active.
exec_phase run-survey-browser.sh off 8960 55560
exec_phase run-survey-admin-report.sh off 8962 55562
exec_phase run-progress-browser.sh off 8964 55564
exec_phase run-survey-browser.sh on 8961 55561
exec_phase run-survey-admin-report.sh on 8963 55563
exec_phase run-progress-browser.sh on 8965 55565
printf 'COMBINED_PASS app=%s fixture=%s\n' "$expected" "$(git rev-parse HEAD)"
