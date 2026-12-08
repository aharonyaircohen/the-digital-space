#!/bin/bash
# QA runner entrypoint: repo, pre-migration snapshot directory, output directory.
set -euo pipefail
repo=$1 base=$2 out=$3
bash "$repo/ops/qa/chi9-learner-art-colors.sh" "$repo" "$base" "$out" "$repo/ops/qa/chi9-learner-controls-fixture.cjs"
