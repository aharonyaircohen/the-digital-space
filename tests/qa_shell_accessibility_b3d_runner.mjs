import { spawnSync } from 'node:child_process'
const result = spawnSync('python3', ['tests/qa_shell_accessibility_b3d.py'], {stdio:'inherit'})
process.exit(result.status ?? 1)
