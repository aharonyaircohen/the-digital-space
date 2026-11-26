import { spawnSync } from 'node:child_process'
const result = spawnSync('python3', ['tests/quiet-depth-preview.py'], {stdio: 'inherit'})
process.exit(result.status ?? 1)
