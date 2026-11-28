import { spawnSync } from 'node:child_process'
const result = spawnSync('python3', ['tests/qa_protected_preview_journey.py', process.env.PROOF_BASE_URL, '--confirm-disposable-test-db'], {stdio:'inherit'})
if (result.error) throw result.error
process.exit(result.status ?? 1)
