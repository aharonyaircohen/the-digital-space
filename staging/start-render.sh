#!/usr/bin/env bash
set -euo pipefail
node --input-type=module -e '
  import { isRenderStaging } from "./staging/environment.ts"
  if (!isRenderStaging() || process.env.RENDER !== "true") process.exit(1)
'
export NODE_ENV=production
export NEXT_TELEMETRY_DISABLED=1
export PAYLOAD_MEDIA_DIR=/tmp/course-hub-staging-media
npm run migrate:deploy
# Startup never uses owner credentials. Migrations already used the separate
# MIGRATION_DATABASE_URL in their own child; remove it before bootstrap and the
# public listener so no startup process can inherit it.
unset MIGRATION_DATABASE_URL
echo '[start] migrations and seed complete; bootstrapping with restricted runtime credential'
./node_modules/.bin/tsx staging/bootstrap.ts
echo '[start] bootstrap complete; starting HTTP listener'
exec ./node_modules/.bin/next start --hostname 0.0.0.0 --port "${PORT:?}"
