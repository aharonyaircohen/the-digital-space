#!/usr/bin/env bash
# Disposable loopback proof only. Retains evidence; never points at a live database.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
: "${PG_BIN:?Set PG_BIN to disposable PostgreSQL binaries}"
pg_port="${WAITLIST_PROOF_PG_PORT:-55439}"
app_port="${WAITLIST_PROOF_APP_PORT:-8866}"
[[ "$pg_port" =~ ^[0-9]{4,5}$ && "$app_port" =~ ^[0-9]{4,5}$ ]]
((10#$pg_port >= 1024 && 10#$pg_port <= 65535 && 10#$app_port >= 1024 && 10#$app_port <= 65535))
export WAITLIST_PROOF_PG_PORT="$pg_port"
umask 077
if [[ -x /usr/sbin/runuser ]]; then export PATH="$PATH:/usr/sbin"; fi
scratch="$(mktemp -d "${TMPDIR:-/tmp}/waitlist-proof-XXXXXX")"
app_pid= db_pid=
cleanup() {
  if [[ -n "$app_pid" ]]; then kill "$app_pid" 2>/dev/null || true; wait "$app_pid" 2>/dev/null || true; fi
  if [[ -n "$db_pid" ]]; then kill "$db_pid" 2>/dev/null || true; wait "$db_pid" 2>/dev/null || true; fi
}
trap cleanup EXIT
openssl rand -hex 24 > "$scratch/password"
extra=(); if [[ -n "${PG_SHARE:-}" ]]; then extra+=(-L "$PG_SHARE"); fi
"$PG_BIN/initdb" -D "$scratch/db" "${extra[@]}" --encoding UTF8 --locale C.UTF-8 --username waitlist_proof --auth scram-sha-256 --pwfile "$scratch/password" --no-instructions > "$scratch/initdb.log"
"$PG_BIN/postgres" -D "$scratch/db" -p "$pg_port" -h 127.0.0.1 -c unix_socket_directories= -c jit=off > "$scratch/postgres.log" 2>&1 &
db_pid=$!
for i in {1..30}; do
  if "$PG_BIN/pg_isready" -h 127.0.0.1 -p "$pg_port" >/dev/null; then break; fi
  kill -0 "$db_pid"
  sleep 1
done
export PGPASSWORD="$(cat "$scratch/password")"
"$PG_BIN/createdb" -h 127.0.0.1 -p "$pg_port" -U waitlist_proof waitlist
export DATABASE_URL="postgres://waitlist_proof:$PGPASSWORD@127.0.0.1:$pg_port/waitlist"
export RENDER_GIT_COMMIT="$(git rev-parse HEAD)" WAITLIST_EXPECTED_SHA="$(git rev-parse HEAD)"
export APP_ENV=local EMAIL_SENDING_ENABLED=false NEXT_TELEMETRY_DISABLED=1 WAITLIST_ENABLED=true
export WAITLIST_ORIGIN="http://127.0.0.1:$app_port" WAITLIST_RATE_SECRET="$(openssl rand -hex 32)" PAYLOAD_SECRET="$(openssl rand -hex 32)"
export WAITLIST_EXCLUDED_EMAILS=excluded@example.invalid
export WAITLIST_PROOF_EVIDENCE="$scratch/evidence" PAYLOAD_MEDIA_DIR="$scratch/media"
export PAYLOAD_PROOF_DIST=".next-proof-waitlist-$app_port"
mkdir -p "$WAITLIST_PROOF_EVIDENCE"
./node_modules/.bin/payload run tests/waitlist-bootstrap.ts > "$scratch/bootstrap.log" 2>&1
grep -Fq "PASS disposable local schema bootstrap" "$scratch/bootstrap.log"
./node_modules/.bin/payload run tests/waitlist-postgres.ts > "$scratch/postgres-proof.log" 2>&1
grep -Fq "PASS waitlist real Postgres" "$scratch/postgres-proof.log"
./node_modules/.bin/payload run tests/waitlist-bootstrap.ts > "$scratch/restart.log" 2>&1
grep -Fq "PASS disposable local schema bootstrap" "$scratch/restart.log"
export WAITLIST_EXCLUDED_EMAILS="$(node -p 'JSON.parse(require("fs").readFileSync(process.env.WAITLIST_PROOF_EVIDENCE+"/fixtures.json","utf8")).excludedEmails')"
export WAITLIST_EXCLUDED_ENTRY_IDS="$(node -p 'JSON.parse(require("fs").readFileSync(process.env.WAITLIST_PROOF_EVIDENCE+"/fixtures.json","utf8")).excludedPhone')"
export WAITLIST_EXCLUDED_PHONES="$(node -p 'JSON.parse(require("fs").readFileSync(process.env.WAITLIST_PROOF_EVIDENCE+"/fixtures.json","utf8")).excludedPhones||""')"
./node_modules/.bin/next dev --hostname 127.0.0.1 --port "$app_port" --webpack > "$scratch/next.log" 2>&1 &
app_pid=$!
ready=false
for i in {1..90}; do
  if curl --silent --fail "http://127.0.0.1:$app_port/api/health" >/dev/null; then ready=true; break; fi
  kill -0 "$app_pid"
  sleep 1
done
[[ "$ready" == true ]]
export WAITLIST_QA_FIXTURES="$WAITLIST_PROOF_EVIDENCE/fixtures.json" WAITLIST_QA_OUT="$WAITLIST_PROOF_EVIDENCE/screenshots" WAITLIST_QA_BASE="http://127.0.0.1:$app_port"
node ops/qa/waitlist.cjs > "$scratch/browser.log" 2>&1
printf 'PASS waitlist disposable PostgreSQL, restart, API and browser proof; evidence: %s\n' "$WAITLIST_PROOF_EVIDENCE"
