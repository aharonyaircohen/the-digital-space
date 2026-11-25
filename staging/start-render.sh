#!/usr/bin/env bash
set -euo pipefail
[[ "${PAYLOAD_RENDER_STAGING:-}" == 1 && "${RENDER:-}" == true ]] || exit 1
export NODE_ENV=production
export NEXT_TELEMETRY_DISABLED=1
export PAYLOAD_MEDIA_DIR=/tmp/course-hub-staging-media
./node_modules/.bin/payload migrate
./node_modules/.bin/tsx staging/bootstrap.ts
exec ./node_modules/.bin/next start --hostname 0.0.0.0 --port "${PORT:?}"
