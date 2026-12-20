#!/usr/bin/env bash
# PG_BIN must point to the PostgreSQL bin directory; PG_SHARE is only needed for an extracted package.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
: "${PG_BIN:?Set PG_BIN to the PostgreSQL binary directory}"
port="${PROOF_PG_PORT:-55432}"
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
"$PG_BIN/createdb" -h 127.0.0.1 -p "$port" -U course_dev course_hub
"$PG_BIN/psql" -h 127.0.0.1 -p "$port" -U course_dev -d course_hub -Atc 'show server_version'
export DATABASE_URL="postgres://course_dev:$PGPASSWORD@127.0.0.1:$port/course_hub"
export PAYLOAD_SECRET="$(openssl rand -hex 32)" PROOF_ADMIN_PASSWORD="$(openssl rand -hex 20)"
export PAYLOAD_MEDIA_DIR="$scratch/media"
export EMAIL_SENDING_ENABLED=false
export NEXT_TELEMETRY_DISABLED=1
export PAYLOAD_PROOF_DIST=".next-proof/$app_port"
./node_modules/.bin/next dev --hostname 127.0.0.1 --port "$app_port" --webpack > "$scratch/next.log" 2>&1 &
app_pid=$!
trap 'rc=$?; if ((rc)); then tail -100 "$scratch/next.log" 2>/dev/null || true; fi; cleanup' EXIT
for i in {1..70}; do
  if ! kill -0 "$app_pid" 2>/dev/null; then exit 1; fi
  if curl -sS -o /dev/null "$PROOF_BASE_URL/admin"; then break; fi
  sleep 1
done
if [[ "${PROOF_SKIP_SMOKE:-}" != 1 ]]; then node tests/smoke.mjs; fi
if [[ "${GROW_ENABLED:-}" == true && "${PROOF_SKIP_SMOKE:-}" != 1 ]]; then
  if ! grep -Eq '"event":"grow_webhook_processed"' "$scratch/next.log"; then
    echo 'Missing Grow structured receipt log' >&2
    exit 1
  fi
  if grep -Eq '/api/webhooks/grow/[a-f0-9]{64}|grow-route-fixture|grow-private-fixture' "$scratch/next.log"; then
    echo 'Grow token or fixture payload appeared in app logs' >&2
    exit 1
  fi
fi
if grep -Eq '/api/webhooks/brevo/[a-f0-9]{64}' "$scratch/next.log"; then
  echo 'Brevo fixture token appeared in app logs' >&2
  exit 1
fi
if [[ -n "${PROOF_EXTRA:-}" ]]; then node "$PROOF_EXTRA"; fi
