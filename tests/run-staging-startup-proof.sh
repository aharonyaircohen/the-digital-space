#!/bin/bash
set -euo pipefail
# Run only in an owned network-isolated container as an unprivileged user.
# Map dpg-bootstrapproof-a to 127.0.0.1; use an isolated task TMPDIR.
: "${PG_BIN:?Set PG_BIN to the PostgreSQL binary directory}"
: "${TMPDIR:?Set TMPDIR to an owned task directory}"
[[ $(id -u) != 0 ]] || { echo 'Disposable PostgreSQL requires an unprivileged user' >&2; exit 2; }
cd "$(dirname "${BASH_SOURCE[0]}")/.."
export PROOF_REPO="$PWD"
export ENFORCE_RESTRICTED_DB_ROLE=true
node --input-type=module -e '
import assert from "node:assert/strict";import {lookup} from "node:dns/promises";
assert.equal((await lookup("dpg-bootstrapproof-a")).address,"127.0.0.1");'

scratch=$(mktemp -d "$TMPDIR/startup.XXXXXX")
"$PG_BIN/initdb" -D "$scratch/db" --encoding UTF8 --locale C.UTF-8 --username cms_owner --auth trust --no-instructions > "$scratch/init.log" 2>&1
"$PG_BIN/postgres" -D "$scratch/db" -p 55475 -h 127.0.0.1 -c unix_socket_directories= -c jit=off > "$scratch/postgres.log" 2>&1 &
db_pid=$!
app_pid=
trap 'if [[ -n "$app_pid" ]]; then kill "$app_pid" 2>/dev/null || true; wait "$app_pid" 2>/dev/null || true; fi; kill "$db_pid" 2>/dev/null || true; wait "$db_pid" 2>/dev/null || true' EXIT
for i in {1..35}; do
 if "$PG_BIN/pg_isready" -h 127.0.0.1 -p 55475 >/dev/null; then break; fi
 sleep 1
done
"$PG_BIN/createdb" -h 127.0.0.1 -p 55475 -U cms_owner bootstrap_startup
export APP_ENV=staging NODE_ENV=production RENDER=true RENDER_EXTERNAL_HOSTNAME=bootstrap-proof.onrender.com
# Regression: Payload derives its upload origin from Render when URL overrides
# are absent. Real site-seed publication must validate those URLs and bytes.
unset SERVER_URL NEXT_PUBLIC_SERVER_URL
export EMAIL_SENDING_ENABLED=false NEXT_TELEMETRY_DISABLED=1 PAYLOAD_MEDIA_DIR="$scratch/media"
export PAYLOAD_SECRET="$(openssl rand -hex 32)" STAGING_ADMIN_PASSWORD="$(openssl rand -hex 24)" STAGING_VIEWER_PASSWORD="$(openssl rand -hex 24)"
export DATABASE_URL=postgres://cms_owner@dpg-bootstrapproof-a:55475/bootstrap_startup
node --import tsx --import ./tests/startup-migration-prerequisite.ts staging/migrate-render.ts
node --input-type=module -e '
import assert from "node:assert/strict"; import pg from "pg"; import {assertRestrictedRuntime} from "./cms/runtime-role.ts";
const client=new pg.Client({connectionString:process.env.DATABASE_URL}); await client.connect(); try {await assert.rejects(assertRestrictedRuntime(client),/Unsafe CMS runtime/);console.log("PASS real staging owner capability is rejected")} finally{await client.end()}'
# Exercise the exact shared runner too: the same owner configuration that
# migrates successfully must stop before seed writes or HTTP startup.
set +e
timeout -k 2s 30s node --import tsx deployment/seed-site.ts > "$scratch/owner-seed.log" 2>&1
owner_exit=$?
set -e
[[ "$owner_exit" == 1 ]] || { cat "$scratch/owner-seed.log"; exit 1; }
grep -Fx '[site-seed] failed; deployment halted phase=payload-init reason=unsafe-runtime' "$scratch/owner-seed.log"
echo 'PASS actual seed runner rejects owner credentials without weakening onInit'
"$PG_BIN/psql" -h 127.0.0.1 -p 55475 -U cms_owner -d bootstrap_startup -v ON_ERROR_STOP=1 > "$scratch/grants.log" <<'SQL'
CREATE ROLE cms_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE bootstrap_startup TO cms_runtime;
GRANT USAGE ON SCHEMA public TO cms_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO cms_runtime;
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON cms_lifecycle_audit FROM cms_runtime;
REVOKE UPDATE,DELETE,TRUNCATE ON article_media_bytes FROM cms_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO cms_runtime;
SQL
export MIGRATION_DATABASE_URL="$DATABASE_URL"
export DATABASE_URL=postgres://cms_runtime@dpg-bootstrapproof-a:55475/bootstrap_startup
node --input-type=module -e '
import pg from "pg";import {assertRestrictedRuntime} from "./cms/runtime-role.ts";
const client=new pg.Client({connectionString:process.env.DATABASE_URL});await client.connect();try{await assertRestrictedRuntime(client);console.log("PASS real staging restricted role accepted")}finally{await client.end()}'
fixture="$scratch/entry"
mkdir -p "$fixture/node_modules/.bin"
ln -s "$PROOF_REPO/staging" "$fixture/staging"
ln -s "$PROOF_REPO/deployment" "$fixture/deployment"
# Publication validation reads committed public image bytes from the app workdir.
ln -s "$PROOF_REPO/public" "$fixture/public"
ln -s "$PROOF_REPO/node_modules/tsx" "$fixture/node_modules/tsx"
cat > "$fixture/package.json" <<'JSON'
{"type":"module","scripts":{"migrate:deploy":"bash deployment/migrate-deploy.sh"}}
JSON
cat > "$fixture/node_modules/.bin/tsx" <<'SH'
#!/bin/bash
exec "$PROOF_REPO/node_modules/.bin/tsx" "$@"
SH
cat > "$fixture/node_modules/.bin/next" <<'SH'
#!/bin/bash
exec node --input-type=module -e '
import assert from "node:assert/strict";import http from "node:http";
assert.equal(process.env.MIGRATION_DATABASE_URL,undefined,"owner secret must not reach listener");
assert.equal(new URL(process.env.DATABASE_URL).username,process.env.PROOF_RUNTIME_ROLE || "cms_runtime");
http.createServer((req,res)=>{res.end("BOOTSTRAP_HTTP_READY")}).listen(Number(process.env.PORT),"127.0.0.1");'
SH
chmod 755 "$fixture/node_modules/.bin/tsx" "$fixture/node_modules/.bin/next"
cd "$fixture"
export PORT=8965
for run in 1 2 owner; do
  if [[ "$run" == owner ]]; then
    export DATABASE_URL="$MIGRATION_DATABASE_URL" PROOF_RUNTIME_ROLE=cms_owner
    unset MIGRATION_DATABASE_URL ENFORCE_RESTRICTED_DB_ROLE
  fi
  bash staging/start-render.sh > "$scratch/startup-$run.log" 2>&1 &
  app_pid=$!
  ready=0
  for i in {1..90}; do
    if ! kill -0 "$app_pid" 2>/dev/null; then cat "$scratch/startup-$run.log"; exit 1; fi
    if node --input-type=module -e 'try{const r=await fetch("http://127.0.0.1:8965/healthz");if(await r.text()!=="BOOTSTRAP_HTTP_READY")process.exit(1)}catch{process.exit(1)}'; then
      ready=1
      break
    fi
    sleep 1
  done
  cat "$scratch/startup-$run.log"
  [[ "$ready" == 1 ]] || exit 1
  if [[ "$run" == owner ]]; then
    grep -F '[cms-runtime] WARNING: managed owner or privileged database capabilities detected; continuing startup' "$scratch/startup-$run.log"
    echo 'PASS default managed-owner fallback -> real seed/onInit -> bootstrap -> isolated HTTP listener'
  else
    echo "PASS actual strict staging startup run $run -> migrations -> restricted seed/onInit -> bootstrap -> isolated HTTP listener"
  fi
  kill "$app_pid"; wait "$app_pid" || true
  app_pid=
  # The first run made real migrated fixtures. Retain one archived seed key and
  # one editor draft before restarting; the second run must preserve both.
  (
    cd "$PROOF_REPO"
    node --input-type=module - "$run" "$scratch" <<'JS'
import assert from 'node:assert/strict'
import {writeFile, readFile} from 'node:fs/promises'
import pg from 'pg'
import {siteOrigin} from './site/seo.ts'
import {readAppConfig} from './staging/environment.ts'
import {articleSource} from './site/articles-source.ts'
const [run, scratch] = process.argv.slice(2)
const client = new pg.Client({connectionString: process.env.DATABASE_URL})
await client.connect()
try {
  assert.equal(siteOrigin(), readAppConfig().serverURL, 'seed validation and Payload upload URLs must share the Render origin')
  const {rows: seeded} = await client.query(`SELECT a.source_id, a._status, m.mime_type, octet_length(b.bytes) AS byte_count
    FROM site_articles a JOIN site_article_media m ON m.id=a.hero_id
    JOIN article_media_bytes b ON b.filename=m.filename ORDER BY a.source_id`)
  assert.equal(seeded.length, articleSource().length, 'actual startup must publish every seeded article with owned hero bytes')
  for (const article of seeded) {
    assert.equal(article._status, 'published')
    assert.match(article.mime_type, /^image\//)
    assert.ok(article.byte_count > 0)
  }
  console.log('PASS real site-seed published article heroes with Render origin and retained image bytes')
  if (run === '1') {
    assert.equal((await client.query("UPDATE site_journeys SET archived_at=now(), archive_reason='Retained startup fixture' WHERE slug='masa-banishima'")).rowCount, 1)
    assert.equal((await client.query("UPDATE site_pages SET _status='draft', title='Editor startup fixture' WHERE path='/water'")).rowCount, 1)
  }
  const {rows: tables} = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name")
  const snapshot = {}
  for (const {table_name: table} of tables) {
    const identifier = '"' + table.replaceAll('"', '""') + '"'
    snapshot[table] = (await client.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) AS rows FROM ${identifier} t`)).rows[0].rows
  }
  const serialized = JSON.stringify(snapshot)
  if (run === '1') await writeFile(scratch + '/retained-rows.json', serialized, {mode:0o600})
  else assert.equal(serialized, await readFile(scratch + '/retained-rows.json', 'utf8'), 'repeat startup must preserve all existing rows, versions, retained bytes and audit events')
} finally { await client.end() }
JS
  )
done
echo 'PASS repeated startup preserves existing migrated data, editor drafts, archived seed keys, versions, audit and retained bytes'
