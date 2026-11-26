import {spawnSync} from 'node:child_process'
const result = spawnSync('python3', ['tests/qa_admin_english_two_courses.py'], {stdio:'inherit'})
process.exit(result.status ?? 1)
