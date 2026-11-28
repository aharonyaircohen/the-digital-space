#!/usr/bin/env bash
set -euo pipefail
[[ "$BASE" =~ ^[a-f0-9]{40}$ && "$HEAD_SHA" =~ ^[a-f0-9]{40}$ ]]
[[ "$(git rev-parse HEAD)" == "$HEAD_SHA" && "$(git show -s --format=%P HEAD)" == "$BASE" ]]
[[ "$(git diff --name-status "$BASE" "$HEAD_SHA")" == "$(printf 'A\ttests/isolated-qa/request.json')" ]]
case "$HEAD_REF" in
  test/isolated-qa-survey-v2) recipe=survey-v2; fixture=d5e341873c727a607f4d6a0ae9673d3588a1aa63;;
  test/isolated-qa-coverage) recipe=coverage; fixture=ed19cc26f5abe35eff61ba0f9d44bbd0b4179a1a;;
  *) exit 1;;
esac
printf '{"recipe":"%s","fixture":"%s"}\n' "$recipe" "$fixture" | cmp -s - tests/isolated-qa/request.json
printf 'recipe=%s\nfixture=%s\n' "$recipe" "$fixture" >> "$GITHUB_OUTPUT"
