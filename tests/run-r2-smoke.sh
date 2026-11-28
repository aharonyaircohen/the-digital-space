#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
export APP_ENV=local
export R2_ACCOUNT_ID=0123456789abcdef0123456789abcdef
export R2_BUCKET=private-media
export R2_ACCESS_KEY_ID=fixture-key
export R2_SECRET_ACCESS_KEY=fixture-secret
port="${PROOF_R2_PORT:-9581}"
export R2_LOCAL_ENDPOINT="http://127.0.0.1:$port"

node tests/r2-fixture.mjs "$port" &
fixture_pid=$!
trap 'kill "$fixture_pid" 2>/dev/null || true' EXIT
for attempt in {1..30}; do
  kill -0 "$fixture_pid"
  if [[ "$(curl -s -o /dev/null -w '%{http_code}' "$R2_LOCAL_ENDPOINT")" == 403 ]]; then
    break
  fi
  sleep 1
done
bash tests/run-local.sh
