#!/usr/bin/env bash
# One standalone production-build replay; caller installs locked deps and local tools.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
test -z "${DATABASE_URL:-}${RENDER:-}${PAYLOAD_RENDER_STAGING:-}${PGSERVICE:-}"
test "$(git rev-parse HEAD^)" = '9df04d1f28d8f99441378ff52e72da132883b832'
test "$(git rev-parse HEAD^^)" = '6cee45d245d610b39f53fcb436b5c7fa77efe541'
test "$(git rev-parse HEAD^^^)" = '41dc7b1d5ba55b5a783ef029df7a8f61eb22e124'
: "${PG_BIN:?Set PG_BIN to local PostgreSQL executables}"
: "${PROOF_BROWSER:?Set PROOF_BROWSER to local Chromium executable}"
test -x "$PG_BIN/pg_ctl"
test -x "$PROOF_BROWSER"
umask 077
scratch="$(mktemp -d)"
app_pid=
cleanup() {
  if [[ -n "$app_pid" ]]; then kill "$app_pid" 2>/dev/null || true; wait "$app_pid" 2>/dev/null || true; fi
  "$PG_BIN/pg_ctl" -D "$scratch/db" -m fast -w stop >/dev/null 2>&1 || true
  rm -rf "$scratch"
}
trap 'rc=$?; if ((rc)); then tail -65 "$scratch/server.log" 2>/dev/null || true; fi; cleanup' EXIT
unset PGOPTIONS PGHOSTADDR PGSERVICEFILE
unset SURVEY_NATIVE_LOCAL_PROOF SURVEY_NATIVE_ADMIN_PROOF PROGRESS_NATIVE_LOCAL_PROOF
unset GOOGLE_LEARNER_PILOT GOOGLE_ADMIN_PILOT GOOGLE_ADMIN_PROVISION_ON_START
export NODE_ENV=production PAYLOAD_LOCAL_BENCHMARK=1 PAYLOAD_MIGRATION_TEST=1
export SURVEY_ADMIN_TRANSITION_DIAGNOSTIC=1 SURVEY_ADMIN_PRODUCTION_DIAGNOSTIC=1 SURVEY_BROWSER_MODE=off
export NEXT_TELEMETRY_DISABLED=1 NEXT_IGNORE_INCORRECT_LOCKFILE=1 npm_config_offline=true
export PAYLOAD_PROOF_DIST=".next-proof/8974-built-admin"
export PROOF_BASE_URL="http://127.0.0.1:8974" SURVEY_FIXTURE_SHA="$(git rev-parse HEAD)"
export SURVEY_FIXTURE_FILE="$scratch/fixture.json" PAYLOAD_MEDIA_DIR="$scratch/media"
db="course_survey_qa_$(openssl rand -hex 8)"
openssl rand -hex 24 >"$scratch/password"
export PGPASSWORD="$(cat "$scratch/password")" PAYLOAD_SECRET="$(openssl rand -hex 32)"
export PGHOST=127.0.0.1 PGPORT=55574 PGUSER=course_dev PGCONNECT_TIMEOUT=5
"$PG_BIN/initdb" -D "$scratch/db" -U "$PGUSER" --auth=scram-sha-256 --pwfile="$scratch/password" --no-instructions >/dev/null
"$PG_BIN/pg_ctl" -D "$scratch/db" -l "$scratch/postgres.log" -o "-h 127.0.0.1 -p $PGPORT -c unix_socket_directories= -c jit=off" -w start >/dev/null
"$PG_BIN/createdb" "$db"
export PGDATABASE="$db" DATABASE_URL="postgres://$PGUSER:$PGPASSWORD@$PGHOST:$PGPORT/$db"
timeout -k 5s 120s node --import tsx staging/migrate-render.ts
timeout -k 5s 80s node --import tsx tests/seed-built-admin-transition.mts
timeout -k 5s 300s ./node_modules/.bin/next build --webpack
./node_modules/.bin/next start --hostname 127.0.0.1 --port 8974 >"$scratch/server.log" 2>&1 &
app_pid=$!
# Wait on a non-admin route; do not prewarm /admin or /admin/login.
ready=0
for i in {1..40}; do
  if ! kill -0 "$app_pid" 2>/dev/null; then exit 1; fi
  if [[ "$(curl --max-time 3 -s -o /dev/null -w '%{http_code}' "$PROOF_BASE_URL/healthz")" == 200 ]]; then ready=1; break; fi
  sleep 1
done
test "$ready" = 1
timeout -k 5s 160s python3 tests/qa_survey_admin_report.py
