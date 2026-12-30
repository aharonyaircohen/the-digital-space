#!/usr/bin/env bash
# Disposable synthetic DB only. Never read dotenv or connect to a provider.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
scratch=$(mktemp -d "${TMPDIR:-/tmp}/masa-journey.XXXXXX")
proof_container="masa-journey-${GITHUB_RUN_ID:-local}-$$"
docker run --detach --rm --name "$proof_container" --publish 127.0.0.1:55535:5432 \
  --env POSTGRES_HOST_AUTH_METHOD=trust --env POSTGRES_DB=task135 postgres:16-bookworm >/dev/null
trap 'docker stop "$proof_container" >/dev/null' EXIT
for attempt in {1..30}; do
  if docker exec "$proof_container" pg_isready -U postgres >/dev/null; then break; fi
  sleep 1
done
docker exec "$proof_container" pg_isready -U postgres
# Empty environment also excludes inherited provider credentials and NODE_OPTIONS.
env -i PATH="$PATH" TMPDIR="$scratch" APP_ENV=local NODE_ENV=development \
  DATABASE_URL=postgres://postgres@127.0.0.1:55535/task135 \
  PAYLOAD_SECRET=synthetic-journey-ci-only-at-least-32-characters \
  SERVER_URL=https://example.invalid PAYLOAD_MEDIA_DIR="$scratch/media" \
  EMAIL_SENDING_ENABLED=false EMAIL_TEST_SEND_ENABLED=false EMAIL_TRANSPORT=capture EMAIL_PROVIDER=log \
  REGISTRATION_OPEN=false PAYMENT_SIMULATION_ENABLED=false WAITLIST_CONVERSION_ENABLED=false \
  WAITLIST_RATE_SECRET=synthetic-local-rate-at-least-32-characters WAITLIST_EXCLUDED_EMAILS=excluded@example.invalid \
  NODE_OPTIONS="--require=$PWD/tests/masa-journey-guard.cjs" \
  node node_modules/payload/bin.js run tests/masa-journey-db.ts
