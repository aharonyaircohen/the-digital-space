#!/usr/bin/env bash
# Disposable loopback database only; retained fixture files are never purged here.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
: "${PG_BIN:?Set PG_BIN to the PostgreSQL binary directory}"
: "${TMPDIR:?Set TMPDIR to an isolated cms-phase1-proof directory}"
[[ "$TMPDIR" == *'/cms-phase1-proof/'* || "$TMPDIR" == *'/kod-cms-p1-work/'* ]] || { echo 'Isolated CMS proof TMPDIR required' >&2; exit 2; }
[[ $(id -u) != 0 ]] || { echo 'Run disposable PostgreSQL as an unprivileged user' >&2; exit 2; }
umask 077
mkdir -p "$TMPDIR"
scratch=$(mktemp -d "$TMPDIR/cms.XXXXXX")
db_pid=
cleanup() {
  local status=$?
  if [[ -n "$db_pid" ]]; then
    kill "$db_pid" 2>/dev/null || true
    wait "$db_pid" 2>/dev/null || true
    db_pid=
  fi
  return "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
"$PG_BIN/initdb" -D "$scratch/db" --encoding UTF8 --locale C.UTF-8 --username cms_owner --auth trust --no-instructions > "$scratch/init.log" 2>&1
"$PG_BIN/postgres" -D "$scratch/db" -p 55472 -h 127.0.0.1 -c unix_socket_directories= -c jit=off > "$scratch/postgres.log" 2>&1 &
db_pid=$!
for i in {1..35}; do
  if ! kill -0 "$db_pid" 2>/dev/null; then
    echo 'Disposable PostgreSQL exited before readiness' >&2
    cat "$scratch/postgres.log" >&2
    exit 1
  fi
  if "$PG_BIN/pg_isready" -h 127.0.0.1 -p 55472 >/dev/null; then break; fi
  sleep 1
done
"$PG_BIN/createdb" -h 127.0.0.1 -p 55472 -U cms_owner cms_phase1
export APP_ENV=local NODE_ENV=development EMAIL_SENDING_ENABLED=false
export DATABASE_URL='postgres://cms_owner@127.0.0.1:55472/cms_phase1'
export PAYLOAD_SECRET="$(openssl rand -hex 32)" PAYLOAD_MEDIA_DIR="$scratch/media"
export NEXT_TELEMETRY_DISABLED=1
node node_modules/payload/bin.js run tests/cms-lifecycle.integration.ts
node node_modules/payload/bin.js run tests/cms-corrective.integration.ts
node node_modules/payload/bin.js run tests/cms-access.integration.ts
