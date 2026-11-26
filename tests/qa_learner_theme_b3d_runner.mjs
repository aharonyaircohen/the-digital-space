import {spawnSync} from 'node:child_process'
const result = spawnSync('python3', ['tests/qa_learner_theme_b3d.py'], {stdio:'inherit'})
process.exit(result.status ?? 1)
