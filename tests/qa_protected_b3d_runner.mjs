import {spawnSync} from 'node:child_process'
const r = spawnSync('python3', ['tests/qa_protected_preview_journey.py',process.env.PROOF_BASE_URL,'--confirm-disposable-test-db'], {stdio:'inherit'})
process.exit(r.status ?? 1)
