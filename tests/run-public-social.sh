#!/usr/bin/env bash
# Disposable PostgreSQL + actual production Next. Retain owned artifacts for diagnosis.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
: "${PG_BIN:?Set PG_BIN to PostgreSQL16 bin}"
umask 077
scratch=$(mktemp -d "${TMPDIR:-/tmp}/public-social.XXXXXX")
printf 'Public social proof artifacts: %s\n' "$scratch"
pg_port=${PROOF_PG_PORT:-55561}
app_port=${PROOF_APP_PORT:-8961}
pg_user=()
if [[ $(id -u) == 0 && -x "$PG_BIN/pg_ctl" ]]; then
  chmod 755 "$scratch"
  mkdir "$scratch/db"
  chown nobody:nogroup "$scratch/db"
  pg_user=(runuser -u nobody --)
fi
extra=(); if [[ -n "${PG_SHARE:-}" ]]; then extra+=(-L "$PG_SHARE"); fi
"${pg_user[@]}" "$PG_BIN/initdb" -D "$scratch/db" "${extra[@]}" --encoding UTF8 --locale C.UTF-8 --username social_fixture --auth trust --no-instructions --no-sync > "$scratch/init.log" 2>&1
"${pg_user[@]}" "$PG_BIN/postgres" -D "$scratch/db" -p "$pg_port" -h 127.0.0.1 -c unix_socket_directories= -c jit=off -c fsync=off > "$scratch/postgres.log" 2>&1 &
pg_pid=$!
app_pid=
cleanup() {
  if [[ -n "$app_pid" ]]; then kill "$app_pid" 2>/dev/null || true; wait "$app_pid" 2>/dev/null || true; fi
  if [[ -x "$PG_BIN/pg_ctl" ]]; then
    "${pg_user[@]}" "$PG_BIN/pg_ctl" -D "$scratch/db" -m fast stop >/dev/null 2>&1 || true
  else
    kill "$pg_pid" 2>/dev/null || true
  fi
  wait "$pg_pid" 2>/dev/null || true
}
trap 'rc=$?; if ((rc)); then tail -n 70 "$scratch/build.log" "$scratch/next.log" "$scratch/seed.log" 2>/dev/null || true; fi; cleanup' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
for i in {1..35}; do
  kill -0 "$pg_pid" 2>/dev/null || { echo 'Owned PostgreSQL failed startup'; exit 1; }
  if "$PG_BIN/pg_isready" -h 127.0.0.1 -p "$pg_port" >/dev/null; then break; fi
  sleep 1
done
"$PG_BIN/createdb" -h 127.0.0.1 -p "$pg_port" -U social_fixture public_social_fixture
export APP_ENV=local PAYLOAD_LOCAL_BENCHMARK=1
export DATABASE_URL="postgres://social_fixture@127.0.0.1:$pg_port/public_social_fixture"
export PAYLOAD_SECRET="$(openssl rand -hex 32)" EMAIL_LINK_SECRET="$(openssl rand -hex 32)"
export EMAIL_SENDING_ENABLED=false EMAIL_PROVIDER=log REGISTRATION_OPEN=false
export WAITLIST_ENABLED=false
export WAITLIST_ORIGIN="http://127.0.0.1:$app_port" WAITLIST_RATE_SECRET="$(openssl rand -hex 32)"
export WAITLIST_EXCLUDED_EMAILS=excluded@example.invalid
export GROW_ENABLED=false NEXT_TELEMETRY_DISABLED=1
export SERVER_URL="http://127.0.0.1:$app_port" NEXT_PUBLIC_SERVER_URL="http://127.0.0.1:$app_port" PROOF_BASE_URL="http://127.0.0.1:$app_port"
export PAYLOAD_MEDIA_DIR="$scratch/media" PUBLIC_SOCIAL_FIXTURES="$scratch/fixtures.json"
export PAYLOAD_PROOF_DIST="${PUBLIC_SOCIAL_DIST:-.next}"
# Block all provider/network calls in seeding, build and HTTP server, including child processes.
export NODE_OPTIONS="${NODE_OPTIONS:-} --require=$PWD/.github/scripts/ci-loopback.cjs"
WAITLIST_ENABLED=true NODE_ENV=development node node_modules/payload/bin.js run tests/public-social-fixtures.ts > "$scratch/seed.log" 2>&1
if [[ "${PUBLIC_SOCIAL_REUSE_BUILD:-}" == 1 ]]; then
  test -s "$PAYLOAD_PROOF_DIST/BUILD_ID"
else
  NODE_ENV=production npm run build > "$scratch/build.log" 2>&1
fi
NODE_ENV=production node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port "$app_port" > "$scratch/next.log" 2>&1 &
app_pid=$!
for i in {1..60}; do
  kill -0 "$app_pid" 2>/dev/null || { echo 'Production Next failed startup'; exit 1; }
  if curl --max-time 2 -s -o /dev/null "$PROOF_BASE_URL/healthz"; then break; fi
  sleep 1
done
node tests/public-social-metadata.integration.mjs
node tests/staging-gate.integration.mjs
NODE_PATH="$(dirname "${PUBLIC_SOCIAL_BROWSER_MODULE:?}")/.." \
GATE_FIXTURE_DATABASE_URL="postgres://social_fixture@dpg-gatefixture-a:$pg_port/public_social_fixture" \
GATE_BROWSER_ARTIFACTS="$scratch/gate-browser" node tests/staging-gate.browser.cjs
if [[ -n "${PWA_PLAYWRIGHT_CLI:-}" ]]; then
  PWA_BASE_URL="$PROOF_BASE_URL" NODE_PATH="$(dirname "$PWA_PLAYWRIGHT_CLI")/.." \
    node "$PWA_PLAYWRIGHT_CLI" test --config=ops/qa/pwa.playwright.config.cjs --workers=1
fi
# Exercise both rollout states against the same production build and owned database.
WAITLIST_RENDER_STATE=disabled node tests/waitlist-metadata.integration.mjs
kill "$app_pid"
wait "$app_pid" || true
export WAITLIST_ENABLED=true
NODE_ENV=production node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port "$app_port" > "$scratch/next-waitlist.log" 2>&1 &
app_pid=$!
for i in {1..60}; do
  kill -0 "$app_pid"
  if curl --max-time 2 -s -o /dev/null "$PROOF_BASE_URL/healthz"; then break; fi
  sleep 1
done
WAITLIST_RENDER_STATE=enabled node tests/waitlist-metadata.integration.mjs
printf 'Production social proof artifacts retained at %s\n' "$scratch"
