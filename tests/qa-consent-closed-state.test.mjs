// Offline proof: execute the runner's real consent helper and consent record block.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import vm from 'node:vm'

const source = readFileSync(join(import.meta.dirname, '..', 'ops', 'qa', 'post-deploy-qa.cjs'), 'utf8')

const helperStart = source.indexOf('function evaluateConsentCheck(')
const helperEnd = source.indexOf('function getEnv(', helperStart)
assert.ok(helperStart >= 0 && helperEnd > helperStart, 'consent helper extraction boundaries')
const helper = source.slice(helperStart, helperEnd)

const consentStart = source.indexOf('      // Consent step: GET only.')
const consentEnd = source.indexOf('\n      // a6) signed-out /learn redirects away', consentStart)
assert.ok(consentStart >= 0 && consentEnd > consentStart, 'consent record extraction boundaries')
const consentBlock = source.slice(consentStart, consentEnd)
assert.match(consentBlock, /evaluateConsentCheck\(r\)/, 'consent record uses the real helper')
assert.doesNotMatch(consentBlock, /\.(fill|click|press|type|submit)\s*\(/, 'consent check stays GET-only')

const runHelper = (input) => vm.runInNewContext(`${helper}\nevaluateConsentCheck(input)`, { input })

async function runConsent({ status = 200, safety = false, footer = false, closed = false }) {
  const records = []
  const shots = []
  const sandbox = {
    CONSENT_PATH: '/courses/masa-banishima/consent',
    scope: 'synthetic',
    page: {},
    loadAndRead: async () => ({
      status,
      finalPath: '/courses/masa-banishima/consent',
      hasSafety: safety,
      hasFooter: footer,
      hasClosedNotice: closed,
    }),
    screenshot: async (_page, filePath) => {
      shots.push(filePath)
      return filePath
    },
    landingShot: (urlPath) => `shot-${urlPath}.png`,
    record: (entry) => records.push(entry),
    redact: (text) => String(text),
  }
  await vm.runInNewContext(`${helper}\n;(async () => { ${consentBlock} })()`, sandbox)
  assert.equal(records.length, 1, 'exactly one consent record')
  assert.equal(shots.length, 1, 'consent page screenshotted')
  return records[0]
}

test('helper: closed notice passes only with footer and 200', () => {
  const pass = runHelper({ status: 200, hasSafety: false, hasFooter: true, hasClosedNotice: true })
  assert.equal(pass.ok, true)
  assert.equal(pass.detail, 'status=200 safety=false footer=true closed=true closed-state: OK')
  assert.equal(runHelper({ status: 200, hasSafety: false, hasFooter: false, hasClosedNotice: true }).ok, false)
  assert.equal(runHelper({ status: 500, hasSafety: false, hasFooter: true, hasClosedNotice: true }).ok, false)
})

const cases = [
  { name: 'closed + footer + 200 passes', input: { footer: true, closed: true }, ok: true, detail: /closed-state: OK/ },
  { name: 'closed without footer fails', input: { closed: true }, ok: false, detail: /closed-state: FAIL/ },
  { name: 'open safety + footer passes', input: { safety: true, footer: true }, ok: true },
  { name: 'open without safety fails', input: { footer: true }, ok: false },
  { name: 'open without footer fails', input: { safety: true }, ok: false },
  { name: 'non-200 fails in closed state', input: { status: 500, footer: true, closed: true }, ok: false },
  { name: 'non-200 fails in open state', input: { status: 500, safety: true, footer: true }, ok: false },
]

for (const c of cases) {
  test(`consent record: ${c.name}`, async () => {
    const record = await runConsent(c.input)
    assert.equal(record.ok, c.ok)
    if (c.detail) assert.match(record.detail, c.detail)
    assert.match(record.detail, /final=\/courses\/masa-banishima\/consent/)
    assert.equal(record.shot, 'shot-/courses/masa-banishima/consent.png')
  })
}
