#!/bin/bash
# Actual staging controls; full axe results retained, implemented targets gated.
qa_sanitizer="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/log-sanitizer.cjs"
if [[ ${QA_SANITIZER_SHELL:-} != "${BASH_SOURCE[0]}" ]]; then
  QA_SANITIZER_SHELL="${BASH_SOURCE[0]}" node "$qa_sanitizer" --run bash "${BASH_SOURCE[0]}" "$@"
  exit $?
fi
set -euo pipefail
base_url=${1:?Expected staging origin} out=${2:?Expected output directory}
# Exact origin checked again in JS before credentials/browser initialization.
[[ $base_url == https://course-hub-private-preview.onrender.com ]] || exit 2
. /root/.codex/node-env.sh
. /srv/ops/secrets/portal-staging-learner-qa.env
export TEST_USER_EMAIL="$STAGING_LEARNER_QA_EMAIL" TEST_USER_PASSWORD="$STAGING_LEARNER_QA_PASSWORD"
export PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers
# Caller owns staging.lock and packaging lock, as with post-deploy-qa.
# Do not nest the packaging lock used by the orchestrator's heavy.sh.
node "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/chi9-admin-accessibility.cjs" "$base_url" "$out"
