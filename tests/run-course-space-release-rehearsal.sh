#!/usr/bin/env bash
# Disposable #51 five -> six -> b3d (no down) release test, never for a live DB.
set -euo pipefail
candidate='8a0f14865ba6a910835108514ce5a1eb488f2a56'
prior='b3d41f887224e0f51c3d847e9387134c2a9f1718'
new_dir="$(git rev-parse --show-toplevel)"
old_dir="$(cd "${1:?Provide exact old checkout path}" && pwd -P)"
[[ "$new_dir" != "$old_dir" && "$(git -C "$old_dir" rev-parse HEAD)" == "$prior" ]]
test "$(git -C "$new_dir" rev-parse HEAD^)" = "$candidate"
git -C "$new_dir" diff --quiet "$candidate" HEAD -- app auth collections migrations staging payload.config.ts payload-types.ts package.json package-lock.json
git -C "$old_dir" diff --quiet HEAD --
for key in ${!PG@} ${!GOOGLE_@} DATABASE_URL PAYLOAD_SECRET RENDER PAYLOAD_RENDER_STAGING CI_DEPLOY; do
  [[ "$key" == PG_BIN ]] && continue
  [[ ! -v "$key" ]] || { echo "Unexpected inherited $key" >&2; exit 1; }
done
: "${PG_BIN:?Use loopback PostgreSQL 16 binaries}"
"$PG_BIN/postgres" --version | grep -Eq 'PostgreSQL\) 16\.'
test -x "$old_dir/node_modules/.bin/next"; test -x "$new_dir/node_modules/.bin/next"
python3 - <<'PY'
import socket
for port in (55583,8983,8984):
    with socket.socket() as sock:
        sock.settimeout(0.5)
        if sock.connect_ex(('127.0.0.1',port)) == 0: raise SystemExit('Fixture port in use')
PY
umask 077
scratch="$(mktemp -d)"
pid=
stop_app() {
  [[ -n "$pid" ]] || return 0
  kill -TERM -- "-$pid" 2>/dev/null || true
  for i in {1..20}; do kill -0 -- "-$pid" 2>/dev/null || break; sleep .1; done
  kill -KILL -- "-$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  for i in {1..20}; do kill -0 -- "-$pid" 2>/dev/null || break; sleep .1; done
  ! kill -0 -- "-$pid" 2>/dev/null || return 1
  pid=
}
cleanup() {
  local rc=$?
  stop_app || rc=1
  if [[ -f "$scratch/db/postmaster.pid" ]]; then
    timeout 10s "$PG_BIN/pg_ctl" -D "$scratch/db" -m immediate -w stop >/dev/null 2>&1 || rc=1
  fi
  rm -rf -- "$scratch"
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
export PGHOST=127.0.0.1 PGPORT=55583 PGUSER=course_dev PGCONNECT_TIMEOUT=5
openssl rand -hex 24 >"$scratch/password"
export PGPASSWORD="$(cat "$scratch/password")" PAYLOAD_SECRET="$(openssl rand -hex 32)"
export PAYLOAD_MEDIA_DIR="$scratch/media" COURSE_RELEASE_FIXTURE_FILE="$scratch/release-fixture.json"
export NEXT_TELEMETRY_DISABLED=1 NEXT_IGNORE_INCORRECT_LOCKFILE=1 npm_config_offline=true
export PAYLOAD_MIGRATION_TEST=1 PAYLOAD_LOCAL_BENCHMARK=1 PAYLOAD_MIGRATING=true
db="course_space_release_$(openssl rand -hex 8)"
timeout 35s "$PG_BIN/initdb" -D "$scratch/db" -U "$PGUSER" --auth=scram-sha-256 --pwfile="$scratch/password" --no-instructions >/dev/null
timeout 35s "$PG_BIN/pg_ctl" -D "$scratch/db" -l "$scratch/postgres.log" -o "-h 127.0.0.1 -p $PGPORT -c unix_socket_directories= -c jit=off" -w start >/dev/null
timeout 10s "$PG_BIN/createdb" --host="$PGHOST" --port="$PGPORT" --username="$PGUSER" "$db"
export PGDATABASE="$db" DATABASE_URL="postgres://$PGUSER:$PGPASSWORD@$PGHOST:$PGPORT/$db"
query() { timeout 10s "$PG_BIN/psql" -XAtq -v ON_ERROR_STOP=1 -c "$1"; }
test "$(query "SELECT current_database() || ':' || host(inet_server_addr()) || ':' || current_user || ':' || session_user")" = "$db:127.0.0.1:$PGUSER:$PGUSER" || { echo 'COURSE_RELEASE_DB identity=FAIL' >&2; exit 1; }
echo 'COURSE_RELEASE_DB identity=PASS local=true users_match=true'
ledger() {
  test "$(query 'SELECT count(*) FROM public.payload_migrations WHERE batch IS NULL OR batch <= 0')" = 0 || return 1
  query "SELECT string_agg(name, ',' ORDER BY name) FROM public.payload_migrations"
}
five='20261125_145835_initial_course_schema,20261125_175132_add_video_course,20261125_182533_add_google_learner_subject,20261125_201907_google_owner_admin,20261125_203105_google_owner_binding'
six="$five,20261127_202207_add_course_space_brand_preset"
migrate() { (cd "$1"; NODE_ENV=production timeout -k 5s 95s node --import tsx staging/migrate-render.ts); }
start() {
  local dir="$1" method="$2" port="$3" environment
  export PROOF_BASE_URL="http://127.0.0.1:$port" PAYLOAD_PROOF_DIST=".next-proof/release-$port"
  if [[ "$method" == start ]]; then environment=production; else environment=development; fi
  pushd "$dir" >/dev/null
  local extra=()
  if [[ "$method" == dev ]]; then extra=(--webpack); fi
  NODE_ENV="$environment" setsid ./node_modules/.bin/next "$method" --hostname 127.0.0.1 --port "$port" "${extra[@]}" >"$scratch/app.log" 2>&1 &
  pid=$!
  popd >/dev/null
  for i in {1..40}; do
    kill -0 "$pid" 2>/dev/null || return 1
    if [[ "$(curl --max-time 2 -s -o /dev/null -w '%{http_code}' "$PROOF_BASE_URL/healthz")" == 200 ]]; then return 0; fi
    sleep 1
  done
  return 1
}
sentinel() {
  test "$(query "SELECT count(*) FROM public.courses c JOIN public.lessons l ON l.course_id=c.id
    JOIN public.enrollments e ON e.course_id=c.id
    JOIN public.users u ON u.id=e.user_id
    WHERE u.id=901003 AND u.role='learner' AND u.email='release-sentinel@example.invalid'
      AND e.id=901004 AND c.id=901001 AND c.title='Synthetic release sentinel' AND c.description='Original before upgrade'
      AND c.state='published' AND c.format='document' AND l.id=901002
      AND l.title='Synthetic release lesson' AND l.position=10 AND l.body->'root'->>'type'='root'")" = 1
}
printf 'COURSE_RELEASE_START prior=%s candidate=%s fixture=%s\n' "$prior" "$candidate" "$(git rev-parse HEAD)"
migrate "$old_dir"
test "$(ledger)" = "$five"
test "$(query "SELECT to_regtype('public.enum_courses_space_brand_preset') IS NULL")" = t
test "$(query "SELECT count(*) FROM public.courses")" = 0
test "$(query "SELECT count(*) FROM public.lessons")" = 0
test "$(query "SELECT count(*) FROM public.users")" = 0
test "$(query "SELECT count(*) FROM public.enrollments")" = 0
# The old HTTP seed failed without a retained assertion. Use only fixed SQL fixture values.
query "BEGIN;
INSERT INTO public.courses (id,title,description,state,format) VALUES
  (901001,'Synthetic release sentinel','Original before upgrade','published','document');
INSERT INTO public.lessons (id,course_id,title,position,body) VALUES
  (901002,901001,'Synthetic release lesson',10,'{\"root\":{\"type\":\"root\",\"version\":1,\"direction\":null,\"format\":\"\",\"indent\":0,\"children\":[]}}'::jsonb);
INSERT INTO public.users (id,role,email) VALUES (901003,'learner','release-sentinel@example.invalid');
INSERT INTO public.enrollments (id,course_id,user_id) VALUES (901004,901001,901003);
COMMIT;" >/dev/null

sentinel
echo 'COURSE_RELEASE_SENTINEL phase=old_five sql=PASS'
migrate "$new_dir"
test "$(ledger)" = "$six"
sentinel
test "$(query "SELECT count(*) FROM public.courses WHERE id=901001 AND space_brand_preset IS NULL")" = 1
query "UPDATE public.courses SET space_brand_preset='deep-green-ripple' WHERE id=901001" >/dev/null
echo 'COURSE_RELEASE_SENTINEL phase=expanded_six legacy_null=true retained=true'
(cd "$new_dir"; export PAYLOAD_PROOF_DIST=".next-proof/release-8984"; NODE_ENV=production timeout -k 10s 300s ./node_modules/.bin/next build --webpack >"$scratch/build.log" 2>&1) || { echo 'COURSE_RELEASE_BUILD candidate=FAIL' >&2; exit 1; }
echo 'COURSE_RELEASE_BUILD candidate=PASS webpack=true'
start "$new_dir" start 8984
echo 'COURSE_RELEASE_HEALTH phase=candidate runtime=next_start result=PASS'
stop_app
migrate "$old_dir"
test "$(ledger)" = "$six"
start "$old_dir" dev 8983
echo 'COURSE_RELEASE_HEALTH phase=rollback runtime=next_dev result=PASS'
stop_app
# /healthz is static; require an actual old-revision Payload read on the expanded schema too.
if ! (cd "$old_dir"; NODE_ENV=production timeout -k 5s 35s node --import tsx --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from './payload.config.ts'
const payload=await getPayload({config,disableOnInit:true})
const pool=payload.db.pool
try {
  const course=await payload.findByID({collection:'courses',id:901001,overrideAccess:true,depth:0})
  const lesson=await payload.findByID({collection:'lessons',id:901002,overrideAccess:true,depth:0})
  assert.equal(course.title,'Synthetic release sentinel')
  assert.equal(lesson.title,'Synthetic release lesson')
  assert.equal(lesson.course,course.id)
  const learner=await payload.findByID({collection:'users',id:901003,overrideAccess:true,depth:0})
  const enrollment=await payload.findByID({collection:'enrollments',id:901004,overrideAccess:true,depth:0})
  assert.equal(learner.role,'learner')
  assert.equal(enrollment.user,learner.id)
  assert.equal(enrollment.course,course.id)
} finally {
  try {await payload.destroy()} finally {await pool.end()}
}
NODE
) >"$scratch/prior-native-read.log" 2>&1; then
  echo 'COURSE_RELEASE_ROLLBACK_NATIVE_READ result=FAIL' >&2; exit 1
fi
echo 'COURSE_RELEASE_ROLLBACK_NATIVE_READ result=PASS'
test "$(ledger)" = "$six"
sentinel
test "$(query "SELECT count(*) FROM public.courses WHERE id=901001 AND space_brand_preset='deep-green-ripple'")" = 1
echo 'COURSE_RELEASE_PASS five_to_six=true rollback_without_down=true rollback_runtime=next_dev synthetic_sql=true'
