#!/usr/bin/env bash
set -euo pipefail
unset MIGRATION_DATABASE_URL
echo '[start] migrations and seed complete; bootstrapping with application runtime credential'
./node_modules/.bin/tsx staging/bootstrap.ts
echo '[start] bootstrap complete; starting HTTP listener'
exec node staging/start-server.mjs --hostname 0.0.0.0 --port "${PORT:?}"
