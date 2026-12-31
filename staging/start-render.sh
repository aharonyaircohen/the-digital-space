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
# The opt-in Staging wrapper provisions a restricted connection using the
# migration owner, then strips that owner credential before bootstrap/listener.
exec node deployment/with-staging-runtime.mjs bash staging/start-runtime.sh
