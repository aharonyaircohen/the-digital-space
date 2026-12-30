#!/usr/bin/env bash
set -euo pipefail
mode=$(node --input-type=module -e '
  import { deploySeedEnvironment } from "./deployment/seed-environment.ts"
  process.stdout.write(deploySeedEnvironment())
')
if [[ "$mode" == staging ]]; then
  # Staging separates owner DDL from the restricted application connection.
  # Validate before mutations; errors never include credential values.
  migration_url=$(node --input-type=module -e '
    import { assertMigrationUrls } from "./deployment/migration-urls.mjs"
    process.stdout.write(assertMigrationUrls())
  ')
  echo '[deploy] credential boundary validated; starting bounded forward migrations'
  DATABASE_URL="$migration_url" env -u MIGRATION_DATABASE_URL timeout -k 5s 360s node --import tsx staging/migrate-render.ts
  unset migration_url
else
  # Preserve the existing production contract; its rollout is a separate task.
  echo '[deploy] starting bounded forward migrations'
  timeout -k 5s 360s npm run migrate
fi
echo '[deploy] migrations complete; starting insert-if-missing CMS seed'
timeout -k 5s 120s node deployment/with-staging-runtime.mjs ./node_modules/.bin/tsx deployment/seed-site.ts
