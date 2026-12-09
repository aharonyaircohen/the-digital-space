import assert from 'node:assert/strict'
import test from 'node:test'
import {resultStatus, isFailure, summarizeResults} from '../ops/qa/qa-results.cjs'
const skip = {ok: null, status: 'external-skip', detail: 'YouTube LOGIN_REQUIRED'}
test('external-skip is explicitly unverified, never pass/fail, and remains in totals', () => {
  assert.equal(resultStatus(skip), 'external-skip')
  assert.equal(isFailure(skip), false)
  assert.deepEqual(summarizeResults([{ok: true}, skip]), {total: 2, passedCount: 1, failed: 0, externalSkipped: 1, problems: 0, blocked: 0, status: 'external-skip', passed: false})
  assert.equal(summarizeResults([{ok: true}]).passed, true)
})
test('failure/problems dominate external skips; malformed skip rows fail closed', () => {
  for (const rows of [[skip, {ok: false}], [skip, {...skip, detail: ''}], [skip, {...skip, ok: false}]]) {
    assert.equal(summarizeResults(rows).status, 'fail')
    assert.equal(summarizeResults(rows).failed, 1)
    assert.equal(summarizeResults(rows).passed, false)
  }
  assert.equal(summarizeResults([skip], 1).status, 'fail')
})

test('runner record/output contract retains skip rows and reason without adding a problem', async () => {
  const {readFileSync} = await import('node:fs')
  const {runInNewContext} = await import('node:vm')
  const source = readFileSync(new URL('../ops/qa/post-deploy-qa.cjs', import.meta.url), 'utf8')
  const fragment = source.slice(source.indexOf('  const record = (entry)'), source.indexOf('  const attachErrorCollectors'))
  const records = [], problems = [], messages = [], files = new Map()
  const context = {results: records, problems, blocked: [], consoleErrors: [], log: messages,
    target: 'staging', baseUrl: 'https://staging.invalid', email: 'synthetic', outDir: '/fixture',
    note: text => messages.push(text), redactDeep: value => value, redact: value => value,
    path: {join: (...parts) => parts.join('/')}, writeFileSafe: (path, body) => files.set(path, body),
    resultStatus, isFailure, summarizeResults, skip}
  runInNewContext(`${fragment}\nrecord({scope:'preview-drafts', name:'playback', ...skip}); writeOutputs({summary:{passed:true}})`, context)
  assert.equal(records.length, 1)
  assert.equal(problems.length, 0)
  assert.match(messages[0], /EXTERNAL SKIP.*LOGIN_REQUIRED/)
  const output = JSON.parse(files.get('/fixture/qa-report.json'))
  assert.deepEqual(output.results[0], {scope:'preview-drafts', name:'playback', ...skip})
  assert.equal(output.summary.passedCount, 0)
  assert.equal(output.summary.externalSkipped, 1)
  assert.equal(output.summary.status, 'external-skip')
  assert.equal(output.summary.passed, false)
  runInNewContext(`record({scope:'preview-drafts', name:'save', ok:false, detail:'HTTP403'}); writeOutputs({summary:{passed:false}})`, context)
  const failure = JSON.parse(files.get('/fixture/qa-report.json'))
  assert.equal(failure.summary.status, 'fail')
  assert.equal(failure.summary.failed, 1)
  assert.equal(problems.length, 1)
})
