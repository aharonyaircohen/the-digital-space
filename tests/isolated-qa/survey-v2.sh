#!/usr/bin/env bash
# Exact SQL-only synthetic recovery proof. Never connect to a hosted database.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
fixture='d5e341873c727a607f4d6a0ae9673d3588a1aa63'
[[ "$(git rev-parse HEAD)" == "$fixture" ]]
git diff --quiet HEAD --
for key in ${!PG@} ${!GOOGLE_@} DATABASE_URL PAYLOAD_SECRET RENDER PAYLOAD_RENDER_STAGING CI_DEPLOY; do
  [[ "$key" == PG_BIN ]] && continue
  [[ ! -v "$key" ]] || { echo "Unexpected inherited $key" >&2; exit 1; }
done
: "${PG_BIN:?PostgreSQL 16 binary directory required}"
"$PG_BIN/postgres" --version | grep -Eq 'PostgreSQL\) 16\.'
umask 077
scratch="$(mktemp -d)"
cleanup() {
  local rc=$?
  if [[ -f "$scratch/pg/postmaster.pid" ]]; then
    timeout -k 2s 8s "$PG_BIN/pg_ctl" -D "$scratch/pg" -m immediate -w stop >/dev/null 2>&1 || rc=1
  fi
  rm -rf -- "$scratch"
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
export PGHOST=127.0.0.1 PGPORT=55585 PGUSER=survey_fixture PGCONNECT_TIMEOUT=5
export NODE_ENV=production PAYLOAD_MIGRATION_TEST=1 PAYLOAD_LOCAL_BENCHMARK=1
openssl rand -hex 24 >"$scratch/pg-password"
export PGPASSWORD="$(cat "$scratch/pg-password")" PAYLOAD_SECRET="$(openssl rand -hex 32)"
timeout -k 3s 25s "$PG_BIN/initdb" -D "$scratch/pg" -U "$PGUSER" --auth=scram-sha-256 --pwfile="$scratch/pg-password" --no-instructions >/dev/null
timeout -k 3s 25s "$PG_BIN/pg_ctl" -D "$scratch/pg" -l "$scratch/pg.log" -o "-h 127.0.0.1 -p $PGPORT -c unix_socket_directories= -c jit=off" -w start >/dev/null
db=course_survey_v2_qa
timeout 10s "$PG_BIN/createdb" -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" --maintenance-db=postgres "$db"
export PGDATABASE="$db" DATABASE_URL="postgres://$PGUSER:$PGPASSWORD@$PGHOST:$PGPORT/$db"
status() { timeout 10s "$PG_BIN/psql" -XAtq -v ON_ERROR_STOP=1 -c "$1"; }
test "$(status "SELECT current_database() || ':' || host(inet_server_addr()) || ':' || current_user || ':' || session_user")" = "$db:127.0.0.1:$PGUSER:$PGUSER"
printf 'SURVEY_V2_SQL fixture=%s event=START utc=%s\n' "$fixture" "$(date -u +%FT%TZ)"
timeout -k 5s 100s node --import tsx staging/migrate-render.ts
test "$(status "SELECT count(*) FROM public.payload_migrations WHERE batch>0")" = 5
test "$(status "SELECT count(*) FROM public.payload_migrations WHERE batch IS NULL OR batch<=0")" = 0
test "$(status "SELECT to_regnamespace('survey_v2_qa') IS NULL")" = t
printf 'SURVEY_V2_SQL fixture=%s event=MIGRATED_FIVE utc=%s\n' "$fixture" "$(date -u +%FT%TZ)"
if ! timeout -k 5s 35s "$PG_BIN/psql" -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -f tests/prove-survey-v2.sql >"$scratch/proof.log" 2>&1; then
  sed -nE 's/^(psql:([[:alnum:]_.\/-]+):[0-9]+): ERROR:[[:space:]]+([A-Z0-9]{5}):.*/SQLSTATE=\3/p' "$scratch/proof.log" | sort -u >&2
  printf 'SURVEY_V2_SQL fixture=%s event=FAIL utc=%s\n' "$fixture" "$(date -u +%FT%TZ)" >&2
  exit 1
fi
test "$(status "SELECT to_regnamespace('survey_v2_qa') IS NULL AND NOT EXISTS(SELECT FROM public.users) AND NOT EXISTS(SELECT FROM public.courses) AND NOT EXISTS(SELECT FROM public.enrollments)")" = t
printf 'SURVEY_V2_SQL fixture=%s event=PASS rollback_verified=true utc=%s\n' "$fixture" "$(date -u +%FT%TZ)"
