'use strict'
// Offline tests for the CHI-9 post-deploy gate. Synthetic data only: no staging
// access, credentials, browser or network. Artifacts stay in one explicit temp dir.
const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const os = require('node:os')
const path = require('node:path')
const baseline = require('./visual-baseline.cjs')
const gate = require('./chi9-post-deploy-gate.cjs')

const sha = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex')
const outDir = path.join(os.tmpdir(), 'chi9-gate-offline')
const cell = gate.cellKey('signed-in-learn', 390, 'light')
const png = (changed = false, filterType = 0) => baseline.encodePngForTest({
  width: 2, height: 2, colorType: 6, filterType,
  colorAt: (x, y) => changed && x === 0 && y === 0 ? [1, 2, 3, 4] : [10, 20, 30, 255],
})
const axeClean = () => ({
  axeVersion: '4.14.1',
  wcag: { violations: [], incomplete: [] },
  bestPractice: { violations: [], incomplete: [] },
})
const debt = {
  page: 'admin-dashboard', rule: 'label', impact: 'critical',
  target: ['#react-select-_r_1_-input'], reason: 'synthetic', evidenceRef: 'synthetic://one',
}
const debtTwo = {
  page: 'admin-dashboard', rule: 'aria-hidden-focus', impact: 'serious',
  target: ['.dropdown-indicator'], reason: 'synthetic', evidenceRef: 'synthetic://two',
}
const policy = (entries) => ({ schemaVersion: 1, entries })

test('identical PNGs pass', () => {
  const result = gate.comparePngBuffers(png(), png())
  assert.equal(result.ok, true)
  assert.equal(result.identicalPixels, true)
})

test('one changed pixel fails', () => {
  const result = gate.comparePngBuffers(png(), png(true))
  assert.equal(result.ok, false)
  assert.equal(result.identicalPixels, false)
})

test('identical pixels pass even when compression differs', () => {
  const result = gate.comparePngBuffers(png(false, 0), png(false, 1))
  assert.equal(result.identicalPixels, true)
  assert.equal(result.ok, true)
})

test('allow-list excuses only the exact reviewed PNG pair', () => {
  const a = png(), b = png(true), c = png(true, 1)
  const entries = [{ cell, baselinePngSha256: sha(a), candidatePngSha256: sha(b), evidenceRef: 'synthetic://pair' }]
  assert.equal(gate.evaluateVisualDiff({ cell, baselineBuf: a, candidateBuf: b, allowlistEntries: entries }).status, 'pass')
  assert.equal(gate.evaluateVisualDiff({ cell, baselineBuf: a, candidateBuf: c, allowlistEntries: entries }).status, 'fail')
})

test('known debt accepts exactly the two reviewed entries and refuses drift', () => {
  assert.equal(gate.validateKnownDebt(policy([debt, debtTwo])).ok, true)
  assert.equal(gate.validateKnownDebt(policy([debt])).ok, false)
  assert.equal(gate.validateKnownDebt(policy([debt, debtTwo, { ...debt, rule: 'extra' }])).ok, false)
  assert.equal(gate.validateKnownDebt(policy([{ ...debt, impact: 'serious' }, debtTwo])).ok, false)
  assert.equal(gate.validateKnownDebt(policy([{ ...debt, target: ['#react-select-_r_1_-input', '.extra'] }, debtTwo])).ok, false)
})

test('axe: exact known debts pass, new serious/critical fails, moderate is reported', () => {
  const result = axeClean()
  result.wcag.violations.push(
    { id: 'label', impact: 'critical', nodes: [{ target: ['#react-select-_r_1_-input'], impact: 'critical' }] },
    { id: 'aria-hidden-focus', impact: 'serious', nodes: [{ target: ['.dropdown-indicator'], impact: 'serious' }] })
  const clean = gate.evaluateAxeForCell({ cell, pageKey: 'admin-dashboard', result, knownDebtEntries: [debt, debtTwo] })
  assert.equal(clean.status, 'pass', JSON.stringify(clean.seriousCritical))

  const drifted = axeClean()
  drifted.wcag.violations.push({ id: 'label', impact: 'critical', nodes: [{ target: ['#other'], impact: 'critical' }] })
  assert.equal(gate.evaluateAxeForCell({ cell, pageKey: 'admin-dashboard', result: drifted, knownDebtEntries: [debt, debtTwo] }).status, 'fail')

  const moderate = axeClean()
  moderate.bestPractice.violations.push({ id: 'region', impact: 'moderate', nodes: [{ target: ['#x'], impact: 'moderate' }] })
  const reported = gate.evaluateAxeForCell({ cell, pageKey: 'admin-dashboard', result: moderate, knownDebtEntries: [debt, debtTwo] })
  assert.equal(reported.status, 'pass')
  assert.equal(reported.reported.bestPractice.length, 1)
})

test('axe result shape rejects missing sections and accepts populated empty findings', () => {
  assert.deepEqual(gate.validateAxeResultShape(axeClean()), [])
  assert.ok(gate.validateAxeResultShape({ axeVersion: '4.14.1' }).length > 0)
  assert.ok(gate.validateAxeResultShape({ ...axeClean(), axeVersion: '0.0.0' }).includes('axe-version-mismatch'))
})

test('live origin guard is staging-exact', () => {
  assert.equal(gate.checkLiveOrigin({ target: 'staging', baseUrl: gate.STAGING_ORIGIN }).ok, true)
  for (const baseUrl of [
    'https://gameofcreation.tech',
    'https://onrender.com',
    'https://course-hub-private-preview.onrender.com.evil.example',
    'http://127.0.0.1:3000',
    'http://localhost',
    'https://user:pass@course-hub-private-preview.onrender.com',
    'https://course-hub-private-preview.onrender.com/login',
    'https://course-hub-private-preview.onrender.com/?x=1',
  ]) assert.equal(gate.checkLiveOrigin({ target: 'staging', baseUrl }).ok, false, baseUrl)
  assert.equal(gate.checkLiveOrigin({ target: 'prod', baseUrl: gate.STAGING_ORIGIN }).ok, false)
})

test('pointer schema requires ACCEPTED status, 48 captures, a 40-hex SHA and a contained manifest', () => {
  const ok = {
    schemaVersion: 1, status: 'ACCEPTED', baselineDirectory: 'post-229', manifest: 'post-229/manifest.json',
    manifestSha256: 'a'.repeat(64), stagingCommitSha: 'b'.repeat(40), captureCount: 48,
  }
  assert.equal(gate.validatePointer(ok).ok, true)
  assert.equal(gate.validatePointer({ ...ok, status: 'PENDING' }).ok, false)
  assert.equal(gate.validatePointer({ ...ok, captureCount: 47 }).ok, false)
  assert.equal(gate.validatePointer({ ...ok, stagingCommitSha: 'short' }).ok, false)
  assert.equal(gate.validatePointer({ ...ok, manifest: 'other/manifest.json' }).ok, false)
})

test('allow-list rejects duplicates, unknown cells and hash drift', () => {
  const entry = { cell, reason: 'synthetic', evidenceRef: 'synthetic://pair', baselinePngSha256: 'a'.repeat(64), candidatePngSha256: 'b'.repeat(64) }
  const base = { schemaVersion: 1, baselineManifestSha256: 'c'.repeat(64), inheritedBaselineExplanations: [], entries: [entry] }
  assert.equal(gate.validateAllowlist(base, { expectedManifestSha256: 'c'.repeat(64) }).ok, true)
  assert.equal(gate.validateAllowlist({ ...base, entries: [entry, entry] }, {}).ok, false)
  assert.equal(gate.validateAllowlist({ ...base, entries: [{ ...entry, cell: 'unknown-cell' }] }, {}).ok, false)
  assert.equal(gate.validateAllowlist({ ...base, baselineManifestSha256: 'd'.repeat(64) }, { expectedManifestSha256: 'c'.repeat(64) }).ok, false)
})

test('output directory is explicit and retained', () => {
  assert.equal(path.isAbsolute(outDir), true)
  assert.ok(outDir.startsWith(os.tmpdir()))
})
