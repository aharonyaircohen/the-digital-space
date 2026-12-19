#!/usr/bin/env bash
# Own disposable cluster only. Retain all files; stop only our own postgres PID.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
: "${PG_BIN:?PostgreSQL16 bin required}"
: "${TMPDIR:?Isolated job TMPDIR required}"
[[ "$TMPDIR" == *'/cms-phase2-proof'* ]] || { echo 'Dedicated phase2 proof TMPDIR required' >&2; exit 2; }
[[ $(id -u) != 0 ]] || { echo 'Run disposable PostgreSQL as nonroot' >&2; exit 2; }
umask 077
mkdir -p "$TMPDIR"
scratch=$(mktemp -d "$TMPDIR/proof.XXXXXX")
"$PG_BIN/initdb" -D "$scratch/db" --encoding UTF8 --locale C.UTF-8 --username cms_phase2 --auth trust --no-instructions > "$scratch/init.log" 2>&1
"$PG_BIN/postgres" -D "$scratch/db" -p 55473 -h 127.0.0.1 -c unix_socket_directories= -c jit=off > "$scratch/postgres.log" 2>&1 &
proof_pid=$!
cleanup() { kill "$proof_pid" 2>/dev/null || true; wait "$proof_pid" 2>/dev/null || true; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
for i in {1..35}; do
  kill -0 "$proof_pid" 2>/dev/null || { echo 'Owned PostgreSQL failed startup' >&2; exit 1; }
  if "$PG_BIN/pg_isready" -h 127.0.0.1 -p 55473 >/dev/null; then break; fi
  sleep 1
done
"$PG_BIN/createdb" -h 127.0.0.1 -p 55473 -U cms_phase2 cms_phase2
export CMS_PHASE2_TEST_DATABASE_URL=postgres://cms_phase2@127.0.0.1:55473/cms_phase2
export EMAIL_SENDING_ENABLED=false
node tests/cms-survey-phase2.integration.mjs

"$PG_BIN/createdb" -h 127.0.0.1 -p 55473 -U cms_phase2 cms_phase2_runtime
export APP_ENV=local NODE_ENV=development DATABASE_URL=postgres://cms_phase2@127.0.0.1:55473/cms_phase2_runtime
export PAYLOAD_SECRET=disposable-cms-phase2-runtime-fixture-secret PAYLOAD_MEDIA_DIR="$scratch/media"
export NEXT_TELEMETRY_DISABLED=1
node node_modules/payload/bin.js run tests/cms-survey-phase2-runtime.ts
node node_modules/payload/bin.js run tests/cms-survey-phase2-restart.ts
node node_modules/payload/bin.js run tests/cms-survey-phase2-restart.ts
# Existing behavioral coverage remains authoritative; each proof gets a fresh DB.
for proof in surveys course-overview content-visibility; do
  proof_db="cms_phase2_${proof//-/_}"
  "$PG_BIN/createdb" -h 127.0.0.1 -p 55473 -U cms_phase2 "$proof_db"
  export DATABASE_URL="postgres://cms_phase2@127.0.0.1:55473/$proof_db"
  CMS_PHASE2_LEGACY_PROOF="$proof" node node_modules/payload/bin.js run tests/cms-survey-phase2-legacy.ts
done
