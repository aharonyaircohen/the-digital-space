#!/usr/bin/env bash
set -euo pipefail
# Offline user acceptance: real renderer, local fonts, 390/1280, both themes,
# odd/even feature bands, domain badges/pills, chart series and AA text checks.
: "${PALETTE_REPO:?Set PALETTE_REPO to the candidate checkout}"
export NODE_PATH="${NODE_PATH:-/srv/ops/qa/node_modules}"
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-/srv/ops/qa/browsers}"
exec node --test "$PALETTE_REPO/ops/qa/cosmic-enrichment.browser.test.cjs" "$PALETTE_REPO/ops/qa/cosmic-amethyst.browser.test.cjs"
