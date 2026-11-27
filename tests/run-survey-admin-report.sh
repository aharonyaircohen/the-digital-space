#!/usr/bin/env bash
# PG_BIN must point to the PostgreSQL bin directory; PG_SHARE is only needed for an extracted package.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
: "${PG_BIN:?Set PG_BIN to the PostgreSQL binary directory}"
port="${PROOF_PG_PORT:-55432}"
mode="${1:?expected on or off}"
[[ "$mode" == on || "$mode" == off ]]
db="course_survey_qa_$(openssl rand -hex 8)"
export SURVEY_BROWSER_MODE="$mode"
if [[ "$mode" == on ]]; then export SURVEY_NATIVE_LOCAL_PROOF=1 SURVEY_NATIVE_ADMIN_PROOF=1; else export SURVEY_NATIVE_LOCAL_PROOF=1; unset SURVEY_NATIVE_ADMIN_PROOF; fi
export SURVEY_APP_SHA="$(git rev-parse HEAD^^^^^)" SURVEY_FIXTURE_SHA="$(git rev-parse HEAD)"
test "$(git rev-parse HEAD^)" = '5ac5b03a4bea6123940b421ec4c7c8146996706c'
test "$(git rev-parse HEAD^^)" = 'bce61de2306f3d03535144b141efe368718075c5'
test "$(git rev-parse HEAD^^^)" = '74f9687f1cceddf1c639715428a713204397e918'
test "$(git rev-parse HEAD^^^^)" = '6cee45d245d610b39f53fcb436b5c7fa77efe541'
test "$(git rev-parse HEAD^^^^^)" = '41dc7b1d5ba55b5a783ef029df7a8f61eb22e124'
app_port="${PROOF_APP_PORT:-8866}"
export PROOF_BASE_URL="http://127.0.0.1:$app_port"
umask 077
scratch="$(mktemp -d)"
db_pid=
app_pid=
cleanup() {
  if [[ -n "$app_pid" ]]; then kill "$app_pid" 2>/dev/null || true; fi
  if [[ -n "$db_pid" ]]; then kill "$db_pid" 2>/dev/null || true; fi
  if [[ -n "$db_pid" ]]; then wait "$db_pid" 2>/dev/null || true; fi
  if [[ -n "$app_pid" ]]; then wait "$app_pid" 2>/dev/null || true; fi
  rm -rf "$scratch"
}
trap cleanup EXIT
for pid_file in password; do openssl rand -hex 24 > "$scratch/$pid_file"; done
extra=(); if [[ -n "${PG_SHARE:-}" ]]; then extra+=(-L "$PG_SHARE"); fi
"$PG_BIN/initdb" -D "$scratch/db" "${extra[@]}" --encoding UTF8 --locale C.UTF-8   --username course_dev --auth scram-sha-256 --pwfile "$scratch/password" --no-instructions > "$scratch/pg-init.log"
"$PG_BIN/postgres" -D "$scratch/db" -p "$port" -h 127.0.0.1 -c unix_socket_directories= -c jit=off > "$scratch/pg.log" 2>&1 &
db_pid=$!
export PGPASSWORD="$(cat "$scratch/password")"
for i in {1..35}; do
  if "$PG_BIN/pg_isready" -h 127.0.0.1 -p "$port" >/dev/null; then break; fi
  sleep 1
done
"$PG_BIN/createdb" -h 127.0.0.1 -p "$port" -U course_dev $db
"$PG_BIN/psql" -h 127.0.0.1 -p "$port" -U course_dev -d $db -Atc 'show server_version'
export DATABASE_URL="postgres://course_dev:$PGPASSWORD@127.0.0.1:$port/$db"
export PAYLOAD_SECRET="$(openssl rand -hex 32)" PROOF_ADMIN_PASSWORD="$(openssl rand -hex 20)"
export PAYLOAD_MEDIA_DIR="$scratch/media"
unset GOOGLE_LEARNER_PILOT GOOGLE_ADMIN_PILOT
export NEXT_TELEMETRY_DISABLED=1 NEXT_IGNORE_INCORRECT_LOCKFILE=1 npm_config_offline=true
export PAYLOAD_PROOF_DIST=".next-proof/$app_port"
./node_modules/.bin/next dev --hostname 127.0.0.1 --port "$app_port" --webpack > "$scratch/next.log" 2>&1 &
app_pid=$!
trap 'rc=$?; if ((rc)); then tail -100 "$scratch/next.log" 2>/dev/null || true; fi; cleanup' EXIT
for i in {1..70}; do
  if ! kill -0 "$app_pid" 2>/dev/null; then exit 1; fi
  if [[ "$(curl -sS -o /dev/null -w "%{http_code}" "$PROOF_BASE_URL/admin")" == 200 ]]; then break; fi
  sleep 1
done
export SURVEY_FIXTURE_FILE="$scratch/fixtures.json"
SURVEY_NATIVE_LOCAL_PROOF=1 node --import tsx tests/qa_survey_admin_report_seed.mts
python3 tests/qa_survey_admin_report.py

