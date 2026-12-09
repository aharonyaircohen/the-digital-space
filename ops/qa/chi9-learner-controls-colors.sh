#!/bin/bash
# Capture all child diagnostics before they reach a terminal or redirected log.
qa_sanitizer="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/log-sanitizer.cjs"
if [[ ${QA_SANITIZER_SHELL:-} != "${BASH_SOURCE[0]}" ]]; then
  QA_SANITIZER_SHELL="${BASH_SOURCE[0]}" node "$qa_sanitizer" --run bash "${BASH_SOURCE[0]}" "$@"
  exit $?
fi
# QA runner entrypoint: repo, pre-migration snapshot directory, output directory.
set -euo pipefail
repo=$1 base=$2 out=$3
bash "$repo/ops/qa/chi9-learner-art-colors.sh" "$repo" "$base" "$out" "$repo/ops/qa/chi9-learner-controls-fixture.cjs"
