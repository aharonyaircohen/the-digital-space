#!/bin/bash
set -euo pipefail
# Run only in an owned network-isolated container as an unprivileged user.
# Map dpg-bootstrapproof-a to 127.0.0.1; use an isolated task TMPDIR.
: "${PG_BIN:?Set PG_BIN to the PostgreSQL binary directory}"
: "${TMPDIR:?Set TMPDIR to an owned task directory}"
[[ $(id -u) != 0 ]] || { echo 'Disposable PostgreSQL requires an unprivileged user' >&2; exit 2; }
cd "$(dirname "${BASH_SOURCE[0]}")/.."
export PROOF_REPO="$PWD"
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
export EMAIL_SENDING_ENABLED=false NEXT_TELEMETRY_DISABLED=1 PAYLOAD_MEDIA_DIR="$scratch/media"
export PAYLOAD_SECRET="$(openssl rand -hex 32)" STAGING_ADMIN_PASSWORD="$(openssl rand -hex 24)" STAGING_VIEWER_PASSWORD="$(openssl rand -hex 24)"
export DATABASE_URL=postgres://cms_owner@dpg-bootstrapproof-a:55475/bootstrap_startup
node --import tsx staging/migrate-render.ts
node --input-type=module -e '
import assert from "node:assert/strict"; import pg from "pg"; import {assertRestrictedRuntime} from "./cms/runtime-role.ts";
const client=new pg.Client({connectionString:process.env.DATABASE_URL}); await client.connect(); try {await assert.rejects(assertRestrictedRuntime(client),/Unsafe CMS runtime/);console.log("PASS real staging owner capability is rejected")} finally{await client.end()}'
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
assert.equal(new URL(process.env.DATABASE_URL).username,"cms_runtime");
http.createServer((req,res)=>{res.end("BOOTSTRAP_HTTP_READY")}).listen(Number(process.env.PORT),"127.0.0.1");'
SH
chmod 755 "$fixture/node_modules/.bin/tsx" "$fixture/node_modules/.bin/next"
cd "$fixture"
export PORT=8965
bash staging/start-render.sh > "$scratch/startup.log" 2>&1 &
app_pid=$!
for i in {1..90}; do
 if ! kill -0 "$app_pid" 2>/dev/null; then cat "$scratch/startup.log"; exit 1; fi
 if node --input-type=module -e 'try{const r=await fetch("http://127.0.0.1:8965/healthz");if(await r.text()!=="BOOTSTRAP_HTTP_READY")process.exit(1)}catch{process.exit(1)}'; then
  cat "$scratch/startup.log"
  echo 'PASS actual staging start-render -> owner migrations -> restricted seed/onInit -> real bootstrap -> isolated HTTP listener'
  exit 0
 fi
 sleep 1
done
cat "$scratch/startup.log"
exit 1
