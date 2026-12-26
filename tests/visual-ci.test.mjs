import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
const require = createRequire(import.meta.url)
const {main} = require('../ops/qa/visual-ci.cjs')
const config = () => ({
  VISUAL_PR_ORIGIN: 'https://course-hub-private-preview-pr-294.onrender.com',
  VISUAL_BASE_SHA: 'a'.repeat(40), VISUAL_HEAD_SHA: 'b'.repeat(40),
  VISUAL_LEARNER_EMAIL: 'qa@example.test', VISUAL_LEARNER_PASSWORD: 'synthetic-only',
  VISUAL_BASELINE_DIR: '/tmp/visual-before', VISUAL_OUTPUT_DIR: '/tmp/visual-after',
})

test('orchestrator captures the approved base then compares the complete candidate matrix', async () => {
  const calls = []
  const env = config()
  await main({env, runCapture: async options => {calls.push(options); return {cells: [{ok: true}]}}})
  assert.equal(calls.length, 2)
  assert.equal(calls[0].mode, 'record')
  assert.equal(calls[0].origin, 'https://course-hub-private-preview.onrender.com')
  assert.equal(calls[0].expectedSha, env.VISUAL_BASE_SHA)
  assert.equal(calls[1].mode, 'compare')
  assert.equal(calls[1].origin, env.VISUAL_PR_ORIGIN)
  assert.equal(calls[1].expectedSha, env.VISUAL_HEAD_SHA)
  assert.equal(calls[1].baseline, calls[0].output)
  assert.equal(calls[1].output, env.VISUAL_OUTPUT_DIR)
  for (const call of calls) {
    assert.equal(call.keys, undefined)
    assert.equal(call.widths, undefined)
  }
})

test('missing configuration or unsafe candidate fails before any reference login', async () => {
  for (const key of Object.keys(config())) {
    let captures = 0
    await assert.rejects(main({env: {...config(), [key]: ''}, runCapture: async () => {captures++}}))
    assert.equal(captures, 0, key)
  }
  await assert.rejects(main({env: {...config(), VISUAL_PR_ORIGIN: 'https://course-hub-private-preview.onrender.com'}}), /unsafe-visual-origin/)
})

test('failed reference or capture never proceeds to the candidate', async () => {
  for (const throws of [false, true]) {
    let captures = 0
    await assert.rejects(main({env: config(), runCapture: async () => {
      captures++
      if (throws) throw new Error('build-sha-mismatch')
      return {cells: [{ok: false}]}
    }}))
    assert.equal(captures, 1)
  }
})

test('a real-page comparison or usability failure rejects the CI orchestrator', async () => {
  let captures = 0
  await assert.rejects(main({env: config(), runCapture: async () => {
    captures++
    return {cells: captures === 1 ? [{ok: true}] : [{ok: false, file: 'home-390-dark.png', comparison: {changedPixels: 1}, usability: {tinyText: [], tapTargets: [], overflow: false}}]}
  }}), /visual-or-usability-regression/)
  assert.equal(captures, 2)
})

test('develop PR workflow always runs full-page gate and preserves failure evidence', () => {
  const workflow = readFileSync(new URL('../.github/workflows/visual-gate.yml', import.meta.url), 'utf8')
  assert.match(workflow, /pull_request:/)
  assert.match(workflow, /branches: \[develop\]/)
  assert.match(workflow, /  visual-baseline:/)
  assert.match(workflow, /node ops\/qa\/visual-ci\.cjs/)
  assert.match(workflow, /VISUAL_BASE_SHA: \$\{\{ github.event.pull_request.base.sha \}\}/)
  assert.match(workflow, /VISUAL_HEAD_SHA: \$\{\{ github.event.pull_request.head.sha \}\}/)
  assert.match(workflow, /if: always\(\)/)
  assert.doesNotMatch(workflow, /paths(?:-ignore)?:|continue-on-error:|if:.*(?:secrets|vars)\./)
})
