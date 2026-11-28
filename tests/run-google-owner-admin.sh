#!/usr/bin/env bash
# Disposable local PostgreSQL only; never uses a pre-existing DATABASE_URL.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
: "${PG_BIN:?Set PG_BIN to the local PostgreSQL binary directory}"
port="${OWNER_ADMIN_PG_PORT:-55482}"
umask 077
scratch="$(mktemp -d)"
pid=
cleanup() {
  if [[ -n "$pid" ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  rm -rf "$scratch"
}
trap cleanup EXIT
openssl rand -hex 24 >"$scratch/password"
extra=()
if [[ -n "${PG_SHARE:-}" ]]; then extra+=(-L "$PG_SHARE"); fi
"$PG_BIN/initdb" -D "$scratch/db" "${extra[@]}" --encoding UTF8 --locale C.UTF-8   --username course_dev --auth scram-sha-256 --pwfile "$scratch/password" --no-instructions >"$scratch/pg-init.log"
"$PG_BIN/postgres" -D "$scratch/db" -p "$port" -h 127.0.0.1 -c unix_socket_directories= >"$scratch/pg.log" 2>&1 &
pid="$!"
export PGPASSWORD="$(<"$scratch/password")"
for _ in {1..35}; do
  kill -0 "$pid"
  if "$PG_BIN/pg_isready" -h 127.0.0.1 -p "$port" >/dev/null; then break; fi
  sleep .25
done
"$PG_BIN/createdb" -h 127.0.0.1 -p "$port" -U course_dev course_hub
unset RENDER PAYLOAD_RENDER_STAGING GOOGLE_ADMIN_PILOT GOOGLE_LEARNER_PILOT
export DATABASE_URL="postgres://course_dev:$PGPASSWORD@127.0.0.1:$port/course_hub"
export PAYLOAD_SECRET="$(openssl rand -hex 32)" PAYLOAD_MEDIA_DIR="$scratch/media"
export NODE_ENV=production PAYLOAD_LOCAL_BENCHMARK=1
./node_modules/.bin/payload migrate
./node_modules/.bin/payload migrate
node --import tsx tests/google-owner-admin.mts
