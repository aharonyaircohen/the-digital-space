#!/usr/bin/env bash
# Local only, does not claim full application coverage.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
live='b3d41f887224e0f51c3d847e9387134c2a9f1718'
report="$(mktemp)"
trap 'rm -f "$report"' EXIT
paths=('app/(learner)/_components/protected-media.ts' 'collections/youtube-url.ts' 'collections/course-readiness.ts' 'auth/learner-logout.ts' 'auth/google-config.ts' 'app/(learner)/_components/preview-config.ts' 'staging/environment.ts')
flags=()
for path in "${paths[@]}"; do
  test "$(git hash-object "$path")" = "$(git rev-parse "$live:$path")"
  flags+=("--test-coverage-include=$path")
done
node --test --test-reporter=tap --experimental-test-coverage "${flags[@]}" \
  tests/protected-media.test.mjs tests/youtube-url.test.mjs tests/course-readiness.test.mjs tests/learner-logout.test.mjs tests/google-pilot-config.test.mjs tests/preview-config.test.mjs tests/staging-boundary.test.mjs | tee "$report"
for path in "${paths[@]}"; do
  grep -F "${path##*/}" "$report" | grep -Eq '\|[[:space:]]*[0-9]+\.[0-9]+[[:space:]]*\|'
done
node tests/coverage-inventory.mjs "$live" "${paths[@]}"
