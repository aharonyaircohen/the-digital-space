#!/usr/bin/env bash
set -euo pipefail

# Fail closed before any mutation. The runtime connection is restricted; the
# owner migration connection is a separate credential used only by the
# migration child. Validation errors are sanitized by the helper (no URLs,
# hosts, usernames or passwords in deploy logs).
node --input-type=module -e '
  import { assertMigrationUrls } from "./deployment/migration-urls.mjs"
  assertMigrationUrls()
'
echo '[deploy] credential boundary validated; starting bounded forward migrations'
mode=$(node --input-type=module -e '
  import { deploySeedEnvironment } from "./deployment/seed-environment.ts"
  process.stdout.write(deploySeedEnvironment())
')
owner_url="$MIGRATION_DATABASE_URL"
# Scope the owner credential to the migration child only: it arrives as
# DATABASE_URL, and MIGRATION_DATABASE_URL is removed from the child env.
if [[ "$mode" == staging ]]; then
  DATABASE_URL="$owner_url" env -u MIGRATION_DATABASE_URL timeout -k 5s 360s node --import tsx staging/migrate-render.ts
else
  DATABASE_URL="$owner_url" env -u MIGRATION_DATABASE_URL timeout -k 5s 360s npm run migrate
fi
echo '[deploy] migrations complete; starting insert-if-missing CMS seed on the restricted runtime connection'
# Seed must never inherit the owner credential and must run its normal onInit.
unset MIGRATION_DATABASE_URL
timeout -k 5s 120s ./node_modules/.bin/tsx deployment/seed-site.ts
