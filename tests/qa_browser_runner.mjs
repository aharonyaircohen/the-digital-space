import { spawnSync } from 'node:child_process'
const test = process.env.PROOF_CHAPTER_ADMIN ? 'tests/qa_chapter_admin.py' : process.env.PROOF_CHAPTER ? 'tests/qa_chapter_browser.py' : process.env.PROOF_ADMIN_UI ? 'tests/qa_admin_browser.py' : process.env.PROOF_BROWSER ? 'tests/qa_browser.py' : 'tests/qa_http.py'
const args = [test, process.env.PROOF_BASE_URL, '--bootstrap-empty', '--confirm-disposable-test-db']
const { status } = spawnSync('python3', args, {stdio: 'inherit'})
process.exit(status === null ? 1 : status)
