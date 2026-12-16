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
./node_modules/.bin/tsx staging/bootstrap.ts
exec ./node_modules/.bin/next start --hostname 0.0.0.0 --port "${PORT:?}"
