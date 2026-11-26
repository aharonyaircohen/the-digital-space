import { spawnSync } from 'node:child_process'
const check = spawnSync('python3', ['tests/qa_focus_reflow.py', process.env.PROOF_BASE_URL, '--confirm-disposable-test-db'], {stdio: 'inherit'})
if (check.error) throw check.error
process.exit(check.status ?? 1)
