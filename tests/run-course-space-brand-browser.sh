#!/usr/bin/env bash
# Exact local synthetic fixture; use in a disposable checkout with locked dependencies.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
app='8a0f14865ba6a910835108514ce5a1eb488f2a56'
fixture="$(git rev-parse HEAD)"
[[ "$(git rev-parse HEAD^)" == "$app" ]]
git diff --quiet HEAD --
git diff --quiet "$app" "$fixture" -- app auth collections migrations staging payload.config.ts payload-types.ts package.json package-lock.json
for v in ${!PG@} ${!GOOGLE_@} DATABASE_URL PAYLOAD_SECRET RENDER PAYLOAD_RENDER_STAGING CI_DEPLOY; do
  case "$v" in PG_BIN|PG_SHARE) continue ;; esac
  [[ ! -v "$v" ]] || { echo "Unexpected inherited $v" >&2; exit 1; }
done
export COURSE_SPACE_APP_SHA="$app" COURSE_SPACE_FIXTURE_SHA="$fixture"
: "${PG_BIN:?Use local PostgreSQL bin directory}"
: "${PROOF_BROWSER:?Use local Chromium executable}"
test -x "$PG_BIN/initdb"
test -x "$PROOF_BROWSER"
test -f tests/qa_course_space_brand_browser.py
port=55582
app_port=8982
python3 - "$port" "$app_port" <<'PY'
import socket,sys
for port in map(int,sys.argv[1:]):
    with socket.socket() as sock:
        sock.settimeout(0.5)
        if sock.connect_ex(('127.0.0.1',port)) == 0:
            sys.exit('Fixture port is already in use')
PY
umask 077
scratch="$(mktemp -d)"
app_pid=
cleanup() {
  if [[ -n "$app_pid" ]]; then
    kill -TERM -- "-$app_pid" 2>/dev/null || true
    for i in {1..20}; do kill -0 -- "-$app_pid" 2>/dev/null || break; sleep .1; done
    kill -KILL -- "-$app_pid" 2>/dev/null || true
    wait "$app_pid" 2>/dev/null || true
  fi
  timeout 10s "$PG_BIN/pg_ctl" -D "$scratch/db" -m immediate -w stop >/dev/null 2>&1 || true
  rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
export COURSE_SPACE_FIXTURE_FILE="$scratch/course-space.json" PAYLOAD_MEDIA_DIR="$scratch/media"
export NEXT_TELEMETRY_DISABLED=1 NEXT_IGNORE_INCORRECT_LOCKFILE=1 npm_config_offline=true
export PAYLOAD_MIGRATION_TEST=1 PAYLOAD_LOCAL_BENCHMARK=1
export PAYLOAD_PROOF_DIST=".next-proof/$app_port" PAYLOAD_MIGRATING=true
export PROOF_BASE_URL="http://127.0.0.1:$app_port"
db="course_space_qa_$(openssl rand -hex 8)"
openssl rand -hex 24 >"$scratch/password"
export PGPASSWORD="$(cat "$scratch/password")" PAYLOAD_SECRET="$(openssl rand -hex 32)"
export PGHOST=127.0.0.1 PGPORT="$port" PGUSER=course_dev PGCONNECT_TIMEOUT=5
extra=(); if [[ -n "${PG_SHARE:-}" ]]; then extra+=(-L "$PG_SHARE"); fi
timeout 35s "$PG_BIN/initdb" -D "$scratch/db" "${extra[@]}" --username="$PGUSER" --auth=scram-sha-256 --pwfile="$scratch/password" --no-instructions >/dev/null
timeout 35s "$PG_BIN/pg_ctl" -D "$scratch/db" -l "$scratch/postgres.log" -o "-h 127.0.0.1 -p $port -c unix_socket_directories= -c jit=off" -w start >/dev/null
auth_probe() {
  local database="$1" expected="$2" actual
  actual="$(timeout 10s "$PG_BIN/psql" --no-psqlrc -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" \
    -d "$database" -Atq -v ON_ERROR_STOP=1 \
    -c "SELECT current_database() || ':' || current_user || ':' || session_user || ':' || host(inet_server_addr())" 2>/dev/null)" ||
    { echo 'COURSE_SPACE_PG identity check failed' >&2; return 1; }
  [[ "$actual" == "$expected" ]] || { echo 'COURSE_SPACE_PG identity mismatch' >&2; return 1; }
}
auth_probe postgres "postgres:$PGUSER:$PGUSER:127.0.0.1"
timeout 10s "$PG_BIN/createdb" -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" --maintenance-db=postgres "$db"
auth_probe "$db" "$db:$PGUSER:$PGUSER:127.0.0.1"
echo 'COURSE_SPACE_PG identity=verified loopback=true'
export PGDATABASE="$db" DATABASE_URL="postgres://$PGUSER:$PGPASSWORD@$PGHOST:$PGPORT/$db"
printf 'COURSE_SPACE_START utc=%s app=%s fixture=%s\n' "$(date -u +%FT%TZ)" "$app" "$fixture"
NODE_ENV=production timeout -k 5s 100s node --import tsx staging/migrate-render.ts
if ! NODE_ENV=production timeout -k 5s 80s node --import tsx tests/qa_course_space_brand_seed.mts >"$scratch/seed.log" 2>&1; then
  echo 'COURSE_SPACE_SEED failed (details withheld)' >&2; exit 1
fi
grep -E '^COURSE_SPACE_(MIGRATION down_up_pass ephemeral=true|SEED pass synthetic_roles=3 courses=2 lessons=3)$' "$scratch/seed.log"
NODE_ENV=development setsid ./node_modules/.bin/next dev --hostname 127.0.0.1 --port "$app_port" --webpack >"$scratch/next.log" 2>&1 &
app_pid=$!
ready=0
for i in {1..35}; do
  kill -0 "$app_pid" 2>/dev/null || exit 1
  if [[ "$(curl --max-time 2 -s -o /dev/null -w '%{http_code}' "$PROOF_BASE_URL/healthz")" == 200 ]]; then ready=1; break; fi
  sleep 1
done
test "$ready" = 1
timeout -k 5s 240s python3 tests/qa_course_space_brand_browser.py
printf 'COURSE_SPACE_PASS utc=%s app=%s fixture=%s\n' "$(date -u +%FT%TZ)" "$app" "$fixture"
