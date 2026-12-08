#!/bin/bash
# Offline QA entrypoint: repository, pre-migration snapshot, output directory.
set -euo pipefail
repo=$1 base=$2 out=$3
bash "$repo/ops/qa/chi9-learner-art-colors.sh" "$repo" "$base" "$out" "$repo/ops/qa/chi9-learner-palette-fixture.cjs"
