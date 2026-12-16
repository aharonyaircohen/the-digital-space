#!/usr/bin/env bash
set -euo pipefail
mode=$(node --input-type=module -e '
  import { deploySeedEnvironment } from "./deployment/seed-environment.ts"
  process.stdout.write(deploySeedEnvironment())
')
echo '[deploy] starting bounded forward migrations'
if [[ "$mode" == staging ]]; then
  timeout -k 5s 360s node --import tsx staging/migrate-render.ts
else
  timeout -k 5s 360s npm run migrate
fi
echo '[deploy] migrations complete; starting insert-if-missing CMS seed'
timeout -k 5s 120s ./node_modules/.bin/tsx deployment/seed-site.ts
