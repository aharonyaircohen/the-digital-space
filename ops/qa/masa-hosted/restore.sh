#!/bin/bash
set -euo pipefail
# Restores only the selected run; preserve the same T135_RUN_ID and T135_DEPLOY_SHA.
: "${T135_HOSTED_APPROVED:?Separate hosted and compensating restore approval required}"
[[ "$T135_HOSTED_APPROVED" == yes ]]
export T130_SANDBOX_CLEANUP_APPROVED=yes
exec node "$(dirname "${BASH_SOURCE[0]}")/run.cjs" restore
