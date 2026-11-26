#!/usr/bin/env bash
# Explicit phase-one scope. It is not an application-wide coverage assertion.
set -euo pipefail
output="$(mktemp)"
trap 'rm -f "$output"' EXIT
media='app/(learner)/_components/protected-media.ts'
youtube='collections/youtube-url.ts'

node --test --test-reporter=tap --experimental-test-coverage \
  --test-coverage-lines=80 --test-coverage-branches=80 \
  --test-coverage-include="$media" --test-coverage-include="$youtube" \
  tests/protected-media.test.mjs tests/youtube-url.test.mjs | tee "$output"
# Node only reports loaded files. A missing measured source must fail, not inflate coverage.
grep -Eq 'protected-media\.ts[[:space:]]*\|' "$output"
grep -Eq 'youtube-url\.ts[[:space:]]*\|' "$output"

node --test --test-reporter=tap --experimental-test-coverage \
  --test-coverage-branches=90 --test-coverage-include="$media" \
  tests/protected-media.test.mjs | tee "$output"
grep -Eq 'protected-media\.ts[[:space:]]*\|' "$output"
