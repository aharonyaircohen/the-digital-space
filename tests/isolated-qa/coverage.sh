#!/usr/bin/env bash
# Local only, does not claim full application coverage.
set -euo pipefail
test "$(git rev-parse HEAD)" = "$FIXTURE"
inventory="$(mktemp)"
live='b3d41f887224e0f51c3d847e9387134c2a9f1718'
test "$(git rev-parse HEAD^)" = "$live"
git diff --quiet "$live" HEAD -- app auth collections package.json package-lock.json tsconfig.json
report="$(mktemp)"
trap 'rm -f "$report" "$inventory"' EXIT
product_paths=('app/(learner)/_components/protected-media.ts' 'collections/youtube-url.ts' 'collections/course-readiness.ts' 'auth/learner-logout.ts' 'auth/google-config.ts' 'app/(learner)/_components/preview-config.ts')
supplemental_paths=('staging/environment.ts')
flags=()
for path in "${product_paths[@]}"; do
  test "$(git hash-object "$path")" = "$(git rev-parse "$live:$path")"
  flags+=("--test-coverage-include=$path")
done
printf 'COVERAGE fixture=%s event=START utc=%s\n' "$FIXTURE" "$(date -u +%FT%TZ)"
node --test --test-reporter=tap --experimental-test-coverage "${flags[@]}" \
  tests/protected-media.test.mjs tests/youtube-url.test.mjs tests/course-readiness.test.mjs tests/learner-logout.test.mjs tests/google-pilot-config.test.mjs tests/preview-config.test.mjs | tee "$report"
for path in "${product_paths[@]}"; do
  grep -F "${path##*/}" "$report" | grep -Eq '\|[[:space:]]*[0-9]+\.[0-9]+[[:space:]]*\|'
done
node tests/coverage-inventory.mjs "$FIXTURE" "${product_paths[@]}" > "$inventory"
test "$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")).total' < /dev/null "$inventory")" = 56
node tests/check-coverage-baseline.mjs "$FIXTURE" "$inventory" "$report"
printf 'COVERAGE fixture=%s event=PASS utc=%s\n' "$FIXTURE" "$(date -u +%FT%TZ)"


