#!/usr/bin/env bash
set -euo pipefail
node --input-type=module -e '
  import { isRenderStaging } from "./staging/environment.ts"
  if (!isRenderStaging() || process.env.RENDER !== "true") process.exit(1)
'
export NODE_ENV=production
export NEXT_TELEMETRY_DISABLED=1
export PAYLOAD_MEDIA_DIR=/tmp/course-hub-staging-media
echo '[staging] starting bounded forward migrations'
if timeout -k 5s 120s node --import tsx staging/migrate-render.ts; then
  echo '[staging] migrations complete; starting synthetic bootstrap'
else
  rc=$?
  echo "[staging] migration process halted (exit=$rc); HTTP listener will not start" >&2
  exit "$rc"
fi
./node_modules/.bin/tsx staging/bootstrap.ts
if [[ "${GOOGLE_ADMIN_PROVISION_ON_START:-0}" == "1" ]]; then
  timeout -k 5s 120s node --import tsx staging/provision-google-owner.ts
fi
exec ./node_modules/.bin/next start --hostname 0.0.0.0 --port "${PORT:?}"
