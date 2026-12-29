'use strict'
// Offline tests for the CHI-9 post-deploy gate. Synthetic data only: no staging
// access, credentials, browser or network. Artifacts stay in one explicit temp dir.
const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const os = require('node:os')
const path = require('node:path')
const baseline = require('./visual-baseline.cjs')
const gate = require(process.env.GATE_MODULE || './chi9-post-deploy-gate.cjs')
const httpRegistration = require('./google-registration-http.cjs')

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
  const credentialOrigin = new URL(gate.STAGING_ORIGIN)
  credentialOrigin.username = 'user'
  credentialOrigin.password = 'pass'
  assert.equal(gate.checkLiveOrigin({ target: 'staging', baseUrl: gate.STAGING_ORIGIN }).ok, true)
  for (const baseUrl of [
    'https://gameofcreation.tech',
    'https://onrender.com',
    'https://course-hub-private-preview.onrender.com.evil.example',
    'http://127.0.0.1:3000',
    'http://localhost',
    credentialOrigin.href,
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

const fs = require('node:fs')
const { spawnSync } = require('node:child_process')
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chi9-gate-unit-'))
  const baselineDir = path.join(dir, 'accepted')
  const candidateDir = path.join(dir, 'candidate')
  fs.mkdirSync(baselineDir); fs.mkdirSync(candidateDir)
  const bytes = png()
  const captures = baseline.buildMatrix().map(entry => ({
    pageKey: entry.pageKey, width: entry.width, requestedTheme: entry.theme,
    screenshot: `${gate.cellKey(entry.pageKey, entry.width, entry.theme)}.png`,
    png: { sha256: sha(bytes) }, ok: true, reasons: [], gap: null,
    observed: axeClean(),
  }))
  for (const c of captures) {
    fs.writeFileSync(path.join(baselineDir, c.screenshot), bytes)
    fs.writeFileSync(path.join(candidateDir, c.screenshot), bytes)
  }
  // Match the shared runner's documented, successful alternate-route metadata.
  captures[0].gap = 'documented-alternate-route: actual-screen=landing'
  const gaps = [{ pageKey: captures[0].pageKey, width: captures[0].width, theme: captures[0].requestedTheme, fails: false, na: false, reason: captures[0].gap }]
  const manifest = { schemaVersion: 1, captures, gaps }
  const raw = JSON.stringify(manifest)
  fs.writeFileSync(path.join(baselineDir, 'manifest.json'), raw)
  const pointer = { schemaVersion: 1, status: 'ACCEPTED', baselineDirectory: 'accepted', manifest: 'accepted/manifest.json', manifestSha256: sha(Buffer.from(raw)), stagingCommitSha: 'b'.repeat(40), captureCount: 48 }
  const pointerPath = path.join(dir, 'current.json'), allowlistPath = path.join(dir, 'allowlist.json'), knownDebtPath = path.join(dir, 'debt.json')
  fs.writeFileSync(pointerPath, JSON.stringify(pointer))
  fs.writeFileSync(allowlistPath, JSON.stringify({ schemaVersion: 1, baselineManifestSha256: pointer.manifestSha256, inheritedBaselineExplanations: [], entries: [] }))
  fs.writeFileSync(knownDebtPath, JSON.stringify(policy([debt, debtTwo])))
  const inputs = { pointerPath, allowlistPath, knownDebtPath }
  const loaded = gate.loadAndValidateInputs(inputs)
  const candidateManifest = structuredClone(manifest)
  const evaluate = (overrides = {}) => gate.evaluateCandidate({ candidateDir, candidateManifest, baselineFiles: loaded.baselineFiles, allowlistEntries: [], knownDebtEntries: [debt, debtTwo], acceptedGaps: loaded.acceptedGaps, ...overrides })
  return { dir, inputs, loaded, pointer, manifest, candidateManifest, candidateDir, evaluate, bytes }
}

test('full 48-cell identical matrix passes including accepted alternate routes', () => {
  const f = fixture()
  assert.equal(f.loaded.ok, true, JSON.stringify(f.loaded.failures))
  const result = f.evaluate()
  assert.equal(result.ok, true, JSON.stringify(result.errors))
  assert.equal(result.summary.visualPass, 48)
  assert.equal(result.summary.axePass, 48)
})

test('full evaluator fails unexplained pixels and passes only reviewed exact pair', () => {
  const f = fixture(), c = f.candidateManifest.captures[1], changed = png(true)
  c.png.sha256 = sha(changed)
  fs.writeFileSync(path.join(f.candidateDir, c.screenshot), changed)
  assert.equal(f.evaluate().ok, false)
  const allowed = [{ cell: gate.captureCellKey(c), baselinePngSha256: sha(f.bytes), candidatePngSha256: sha(changed), reason: 'synthetic', evidenceRef: 'synthetic://reviewed' }]
  assert.equal(f.evaluate({ allowlistEntries: allowed }).ok, true)
})

for (const [name, mutate] of [
  ['fewer than48', m => m.captures.pop()],
  ['empty captures', m => { m.captures = [] }],
  ['duplicate substitutes a required cell', m => { m.captures[1] = structuredClone(m.captures[0]) }],
  ['capture error', m => { m.captures[1].ok = false; m.captures[1].reasons = ['capture-error'] }],
  ['unexpected gap', m => { m.captures[1].gap = 'new-gap' }],
  ['axe error/missing audit', m => { delete m.captures[1].observed }],
  ['empty audit', m => { m.captures[1].observed = {} }],
  ['wrong axe version', m => { m.captures[1].observed.axeVersion = '0.0.0' }],
  ['PNG hash mismatch', m => { m.captures[1].png.sha256 = 'f'.repeat(64) }],
  ['unsafe PNG path', m => { m.captures[1].screenshot = '../outside.png' }],
]) test(`full evaluator fails closed: ${name}`, () => {
  const f = fixture(); mutate(f.candidateManifest)
  assert.equal(f.evaluate().ok, false)
})

for (const [name, mutate] of [
  ['missing pointer', f => { f.inputs.pointerPath = path.join(f.dir, 'absent.json') }],
  ['manifest hash mismatch', f => { fs.appendFileSync(path.join(f.dir, 'accepted', 'manifest.json'), '\n') }],
  ['missing policy', f => { f.inputs.allowlistPath = path.join(f.dir, 'absent-policy.json') }],
  ['invalid PNG', f => { fs.writeFileSync(path.join(f.dir, 'accepted', f.manifest.captures[0].screenshot), 'invalid') }],
]) test(`input loading fails closed: ${name}`, () => {
  const f = fixture(); mutate(f)
  assert.equal(gate.loadAndValidateInputs(f.inputs).ok, false)
})

for (const [name, rule, expected] of [
  ['new serious', { id: 'new-rule', impact: 'serious', nodes: [{ target: ['#new'], impact: 'serious' }] }, false],
  ['critical signature drift', { id: 'label', impact: 'critical', nodes: [{ target: ['#different'], impact: 'critical' }] }, false],
  ['empty critical nodes', { id: 'new-rule', impact: 'critical', nodes: [] }, false],
  ['invalid node impact', { id: 'new-rule', impact: 'critical', nodes: [{ target: ['#new'], impact: 'unknown' }] }, false],
  ['minor', { id: 'new-rule', impact: 'minor', nodes: [{ target: ['#new'], impact: 'minor' }] }, true],
]) test(`full evaluator axe: ${name}`, () => {
  const f = fixture(); f.candidateManifest.captures[1].observed.wcag.violations.push(rule)
  assert.equal(f.evaluate().ok, expected)
})

test('full evaluator passes exactly known debt on dashboard and fails page drift', () => {
  const f = fixture(), dashboard = f.candidateManifest.captures.find(c => c.pageKey === 'admin-dashboard')
  const rules = [debt, debtTwo].map(d => ({ id: d.rule, impact: d.impact, nodes: [{ impact: d.impact, target: d.target }] }))
  dashboard.observed.wcag.violations = rules
  assert.equal(f.evaluate().ok, true)
  f.candidateManifest.captures.find(c => c.pageKey !== 'admin-dashboard').observed.wcag.violations = rules
  assert.equal(f.evaluate().ok, false)
})

test('legitimate incomplete null impact is reported separately', () => {
  const f = fixture()
  f.candidateManifest.captures[1].observed.wcag.incomplete.push({ id: 'review', impact: null, nodes: [{ target: ['#review'], impact: null }] })
  assert.equal(f.evaluate().ok, true)
  assert.equal(f.evaluate().summary.incompleteCount, 1)
})

test('CLI missing pointer is nonzero with a saved machine result and no browser', () => {
  const f = fixture(), out = path.join(f.dir, 'cli')
  const result = spawnSync(process.execPath, [require.resolve('./chi9-post-deploy-gate.cjs'), '--target', 'staging', '--baseUrl', gate.STAGING_ORIGIN, '--outDir', out, '--baseline-pointer', path.join(f.dir, 'missing.json')], { env: { ...process.env, STAGING_COMMIT_SHA: 'b'.repeat(40), TEST_USER_EMAIL: '', TEST_USER_PASSWORD: '' }, encoding: 'utf8' })
  assert.equal(result.status, 1)
  const saved = JSON.parse(fs.readFileSync(path.join(out, 'gate-result.json')))
  assert.equal(saved.reason, 'pointer-unreadable')
})

test('shell refuses non-staging target/origin before output side effects', () => {
  const f = fixture(), out = path.join(f.dir, 'must-not-exist')
  for (const [target, origin] of [['prod', gate.STAGING_ORIGIN], ['main', gate.STAGING_ORIGIN], ['staging', 'https://other.onrender.com']]) {
    const result = spawnSync('bash', [path.join(__dirname, 'chi9-post-deploy-gate.sh'), target, out], { env: { ...process.env, BASE_URL: origin }, encoding: 'utf8' })
    assert.equal(result.status, 2)
    assert.equal(fs.existsSync(out), false)
  }
})

test('malformed rules and nodes fail without throwing; identical invalid PNG fails', () => {
  for (const violation of [null, { id: 'bad', impact: 'serious', nodes: [null] }]) {
    const result = axeClean(); result.wcag.violations.push(violation)
    assert.equal(gate.evaluateAxeForCell({ cell, pageKey: 'signed-in-learn', result, knownDebtEntries: [] }).status, 'fail')
  }
  assert.equal(gate.evaluateVisualDiff({ cell, baselineBuf: Buffer.from('bad'), candidateBuf: Buffer.from('bad'), allowlistEntries: [] }).status, 'fail')
})

test('human summary counts incomplete rule observations (not targets) and preserves machine units', () => {
  const f = fixture()
  f.candidateManifest.captures[1].observed.wcag.incomplete.push({
    id: 'color-contrast', impact: 'serious',
    nodes: [{ target: ['#a'], impact: 'serious' }, { target: ['#b'], impact: 'serious' }],
  })
  f.candidateManifest.captures[2].observed.bestPractice.incomplete.push({
    id: 'aria-allowed-role', impact: null,
    nodes: [
      { target: ['#c'], impact: null },
      { target: ['#d'], impact: null },
      { target: ['#e'], impact: null },
      { target: ['#f'], impact: null },
      { target: ['#g'], impact: null },
    ],
  })
  const result = f.evaluate()
  assert.equal(result.ok, true)
  assert.equal(result.summary.incompleteCount, 2)
  assert.equal(result.summary.incompleteRuleObservations, 2)
  assert.equal(Array.isArray(result.incompleteRuleObservations), true)
  assert.equal(result.incompleteRuleObservations.length, 2)
  const totalTargets = result.incompleteRuleObservations.reduce((sum, r) => sum + r.nodes, 0)
  assert.equal(totalTargets, 7)

  const lines = gate.formatGateSummaryLines({
    status: 'pass',
    reason: 'pass',
    visualPass: result.summary.visualPass,
    visualFail: result.summary.visualFail,
    cells: result.summary.cells,
    axePass: result.summary.axePass,
    axeFail: result.summary.axeFail,
    incompleteRuleObservations: result.summary.incompleteRuleObservations,
    captureRecords: 48,
    captureFailures: 0,
  })
  const text = lines.join('\n')
  assert.match(text, /2 incomplete rule observations/)
  assert.doesNotMatch(text, /incomplete nodes/)
})

// CommonJS dependency doubles only, following the offline vm tests elsewhere in
// this package. Source text is executed unchanged; no live browser/network.
function offlineGate(f, onRunner = () => {}, contentResult = 'OK', enrollmentResult = {ok: true, counts: {enrollments: 1, repeatEnrollments: 1, completedLessons: 2, screenshots: 16}}, runtime = {}) {
  const vm = require('node:vm')
  const { createRequire } = require('node:module')
  const modulePath = require.resolve(process.env.GATE_MODULE || './chi9-post-deploy-gate.cjs')
  const realRequire = createRequire(modulePath)
  const output = []
  const fakeProcess = {
    env: {
      ...process.env, STAGING_COMMIT_SHA: 'b'.repeat(40), TEST_USER_EMAIL: 'synthetic@example.invalid', TEST_USER_PASSWORD: 'synthetic-only',
      // Bounded synthetic registration prerequisites; the HTTP lifecycle is doubled below.
      APP_ENV: 'staging', QA_GOOGLE_MOCK_ENABLED: 'true',
      RENDER_SERVICE_ID: 'srv-dc3hk5gu01pc73emb7n0', QA_GOOGLE_RUN_ID: 'e'.repeat(32),
      QA_VERIFIED_STAGING_DB_HOST: 'staging.invalid', QA_PRODUCTION_DB_HOST: 'production.invalid', BASE_URL: gate.STAGING_ORIGIN,
    },
    cwd: () => process.cwd(), stdout: { write: text => output.push(text) }, exitCode: 0,
  }
  const compiled = { exports: {} }
  const customRequire = name => {
    if (name === './runner-session.cjs') return {createRunnerSession: () => runtime.session || {async ready() {}, withLearnerIdentity: use => use({id: 20, email: 'fresh@example.invalid'})}}
    if (name === './site-shell.cjs') return {loadShellCredentials: env => env, async runShardedSiteShell(outDir, count, options) {assert.equal(count, 8); if (runtime.shell) await runtime.shell(options); return {ok: true}}}
    if (name === './content-theme.cjs') return {
      async runContentTheme(options) {
        if (runtime.content) await runtime.content(options)
        assert.equal(options.baseUrl, gate.STAGING_ORIGIN)
        assert.equal(options.email, undefined)
        assert.equal(options.password, undefined)
        return {result: contentResult, cells: Array(20).fill({}), failures: contentResult === 'OK' ? [] : ['unchanged']}
      },
    }
    if (name === './visual-baseline.cjs') return {
      ...baseline,
      async runVisualBaselineCase(options) {
        const visualResult = await onRunner(options)
        const dir = path.join(options.outDir, 'baseline')
        fs.mkdirSync(dir, { recursive: true })
        for (const c of f.candidateManifest.captures) fs.writeFileSync(path.join(dir, c.screenshot), f.bytes)
        fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(f.candidateManifest))
        options.record({ ok: true, name: 'synthetic capture', detail: 'offline' })
        return visualResult !== false
      },
    }
    // The pinned audit is not invoked by this capture double. Keep its file
    // prerequisite job-local so non-root tests need no VPS directory access.
    if (name === './chi9-admin-accessibility.cjs') return { ...realRequire(name), resolveAxeSource: () => f.inputs.pointerPath }
    // Offline double for the bounded HTTP registration lifecycle: no network.
    if (name === './enrollment-e2e.cjs') return {prerequisites: () => [], async runEnrollmentE2E(options) {const result = runtime.enrollment ? await runtime.enrollment(options) : enrollmentResult; if (result === 'throw') throw Error('fixture-only'); if (result?.ok && options.runnerSession.adoptEnrollmentLearner) { let adopted = false; try {options.runnerSession.withLearnerIdentity(() => {adopted = true})} catch {} if (!adopted) options.runnerSession.adoptEnrollmentLearner({id: 20, email: 'fresh@example.invalid', cookie: {name: '__Host-tds-google-session', value: 'X'.repeat(43)}}) } return result}}
    if (name === './google-registration-http.cjs') return {
      prerequisites: () => [],
      createTransport: () => async () => { throw new Error('offline lifecycle must not use transport') },
      async runRegistrationHttp() {
        return {ok: true, entries: 2, counts: qaCounts(0, 2), identities: [], repeat: {sameId: true, additionalUsers: 0}, deny: {enrollments: 403}}
      },
    }
    if (name.endsWith('/playwright')) return { chromium: { async launch() { return runtime.browser || { async close() {} } } } }
    return realRequire(name)
  }
  const source = fs.readFileSync(modulePath, 'utf8')
  vm.runInNewContext('(function(require,module,exports,__dirname,process){' + source + '\n})', { URL, Buffer }, { filename: modulePath })(customRequire, compiled, compiled.exports, path.dirname(modulePath), fakeProcess)
  const args = ['--target', 'staging', '--baseUrl', gate.STAGING_ORIGIN, '--outDir', f.candidateDir,
    '--baseline-pointer', f.inputs.pointerPath, '--allowlist', f.inputs.allowlistPath, '--known-debt', f.inputs.knownDebtPath]
  return { gate: compiled.exports, args, output, fakeProcess }
}

test('saved summary and console count rules rather than unequal node targets', async () => {
  const f = fixture()
  f.candidateManifest.captures[1].observed.wcag.incomplete.push({ id: 'color-contrast', impact: 'serious', nodes: Array.from({ length: 2 }, (_, n) => ({ target: [`#a${n}`], impact: 'serious' })) })
  f.candidateManifest.captures[2].observed.bestPractice.incomplete.push({ id: 'aria-allowed-role', impact: null, nodes: Array.from({ length: 5 }, (_, n) => ({ target: [`#b${n}`], impact: null })) })
  const h = offlineGate(f)
  await h.gate.main(h.args)
  assert.equal(h.fakeProcess.exitCode, 0)
  const text = fs.readFileSync(path.join(f.candidateDir, 'gate-summary.txt'), 'utf8')
  // First assertion about units intentionally works on base: it fails on the
  // original "2 incomplete nodes" wording, not on a new field/export.
  assert.match(text, /2 incomplete rule observations/)
  assert.doesNotMatch(text, /incomplete nodes/)
  const consoleReport = JSON.parse(h.output.join(''))
  assert.equal(consoleReport.axe.incomplete, 2)
  assert.equal(consoleReport.axe.incompleteRuleObservations, 2)
  const saved = JSON.parse(fs.readFileSync(path.join(f.candidateDir, 'gate-result.json')))
  assert.equal(saved.summary.incompleteCount, 2)
  assert.equal(saved.axe.results.flatMap(r => [...r.incomplete.wcag, ...r.incomplete.bestPractice]).reduce((sum, rule) => sum + rule.nodes.length, 0), 7)
})

test('gate runtime supplies the dedicated policy to the shared capture runner', async () => {
  const f = fixture()
  let calls = 0
  const h = offlineGate(f, options => { calls++; assert.equal(options.expectedLearnerId, 20) })
  await h.gate.main(h.args)
  assert.equal(calls, 1)
  assert.equal(h.fakeProcess.exitCode, 0)
})

// --- capture identity binding (additive, validated, never a silent rebind) ---

const verifiedBinding = () => baseline.buildCaptureIdentity({ expectedLearnerId: 6, identityVerified: true })
const legacyAllowlist = (manifestSha) => ({
  schemaVersion: 1, baselineManifestSha256: manifestSha, inheritedBaselineExplanations: [], entries: [],
})

test('gate accepts a legacy allow-list without a binding and a validated additive binding', () => {
  const binding = verifiedBinding()
  const sha256 = 'c'.repeat(64)
  assert.equal(gate.validateAllowlist(legacyAllowlist(sha256), { expectedManifestSha256: sha256, manifestIdentity: binding }).ok, true)
  const migrated = { ...legacyAllowlist(sha256), captureIdentity: binding }
  const result = gate.validateAllowlist(migrated, { expectedManifestSha256: sha256, manifestIdentity: binding })
  assert.equal(result.ok, true, JSON.stringify(result.errors))
})

test('gate refuses a binding that is invalid, unverified, unmatched or has no manifest evidence', () => {
  const binding = verifiedBinding()
  const sha256 = 'c'.repeat(64)
  const base = legacyAllowlist(sha256)
  for (const bad of [
    { ...binding, expectedLearnerId: 2 },
    { ...binding, learnerClass: 'other' },
    { ...binding, identityVerified: false },
    { ...binding, identityVerified: 'true' },
    { ...binding, email: 'synthetic@example.invalid' },
  ]) {
    assert.equal(gate.validateAllowlist({ ...base, captureIdentity: bad }, { expectedManifestSha256: sha256, manifestIdentity: binding }).ok, false, JSON.stringify(bad))
  }
  assert.equal(gate.validateAllowlist({ ...base, captureIdentity: binding }, { expectedManifestSha256: sha256, manifestIdentity: null }).ok, false)
  assert.equal(gate.validateAllowlist({ ...base, captureIdentity: binding }, { expectedManifestSha256: sha256, manifestIdentity: { invalid: true } }).ok, false)
  assert.equal(gate.validateAllowlist({ ...base, captureIdentity: binding }, { expectedManifestSha256: 'd'.repeat(64), manifestIdentity: binding }).ok, false)
})

test('pair matching is unchanged: a binding never excuses hash drift or duplicate cells', () => {
  const sha256 = 'c'.repeat(64)
  const entry = { cell, reason: 'synthetic', evidenceRef: 'synthetic://pair', baselinePngSha256: 'a'.repeat(64), candidatePngSha256: 'b'.repeat(64) }
  const withBinding = { ...legacyAllowlist(sha256), captureIdentity: verifiedBinding(), entries: [entry, entry] }
  assert.equal(gate.validateAllowlist(withBinding, { expectedManifestSha256: sha256, manifestIdentity: verifiedBinding() }).ok, false)
  const drifted = { ...withBinding, entries: [{ ...entry, baselinePngSha256: 'f'.repeat(64) }] }
  assert.equal(gate.validateAllowlist(drifted, { expectedManifestSha256: sha256, manifestIdentity: verifiedBinding(), baselineFiles: new Map([[cell, { sha256: 'a'.repeat(64) }]]) }).ok, false)
})

test('input loading refuses a new manifest when the policy was not explicitly rebound', () => {
  const f = fixture()
  const manifestPath = path.join(f.dir, 'accepted', 'manifest.json')
  const pointerPath = f.inputs.pointerPath
  const next = structuredClone(f.manifest)
  next.captureIdentity = verifiedBinding()
  const raw = JSON.stringify(next)
  fs.writeFileSync(manifestPath, raw)
  const pointer = structuredClone(f.pointer)
  pointer.manifestSha256 = sha(Buffer.from(raw, 'utf8'))
  fs.writeFileSync(pointerPath, JSON.stringify(pointer))
  // The allow-list still points at the previous manifest: no silent rebind.
  const refused = gate.loadAndValidateInputs(f.inputs)
  assert.equal(refused.ok, false)
  assert.ok(refused.failures.some((failure) => String(failure.reason).includes('manifest-sha256-mismatch')))

  // An explicit, validated rebind of the same policy is accepted.
  const policy = { ...legacyAllowlist(pointer.manifestSha256), captureIdentity: verifiedBinding() }
  fs.writeFileSync(f.inputs.allowlistPath, JSON.stringify(policy))
  const accepted = gate.loadAndValidateInputs(f.inputs)
  assert.equal(accepted.ok, true, JSON.stringify(accepted.failures))
})


test('incorporated reviewed candidates require a matching verified binding; legacy and drift remain strict', () => {
  const entry = { cell, reason: 'reviewed', evidenceRef: 'synthetic://reviewed',
    baselinePngSha256: sha(png()), candidatePngSha256: sha(png(true)) }
  const legacy = { ...legacyAllowlist('c'.repeat(64)), entries: [entry] }
  const files = new Map([[cell, { sha256: entry.candidatePngSha256 }]])
  const options = { expectedManifestSha256: legacy.baselineManifestSha256,
    baselineFiles: files, manifestIdentity: verifiedBinding() }
  assert.equal(gate.validateAllowlist(legacy, options).ok, false)
  const bound = { ...legacy, captureIdentity: verifiedBinding() }
  assert.equal(gate.validateAllowlist(bound, options).ok, true)
  assert.equal(gate.validateAllowlist(bound, { ...options, manifestIdentity: null }).ok, false)
  assert.equal(gate.validateAllowlist({ ...bound, captureIdentity: { ...verifiedBinding(), identityVerified: false } }, options).ok, false)
  assert.equal(gate.validateAllowlist(bound, { ...options, expectedManifestSha256: 'd'.repeat(64) }).ok, false)
  assert.equal(gate.validateAllowlist(bound, { ...options, baselineFiles: new Map([[cell, { sha256: 'f'.repeat(64) }]]) }).ok, false)
  const originalOptions = { ...options, baselineFiles: new Map([[cell, { sha256: entry.baselinePngSha256 }]]) }
  assert.equal(gate.validateAllowlist(legacy, originalOptions).ok, true)
})

test('rebind and gate loading incorporate an exact approved PNG pair without excusing reverse or novel changes', () => {
  const f = fixture()
  const original = png(), incorporated = png(true)
  const novel = baseline.encodePngForTest({ width: 2, height: 2, colorType: 6, colorAt: () => [90, 80, 70, 255] })
  assert.notEqual(sha(original), sha(incorporated))
  assert.equal(gate.comparePngBuffers(original, incorporated).ok, false)
  const binding = verifiedBinding()
  const manifest = structuredClone(f.manifest)
  Object.assign(manifest, { screenshotKind: 'fullPage', stagingCommitSha: 'b'.repeat(40),
    commitShaRequired: true, commitShaOk: true, commitShaSource: 'env', captureIdentity: binding })
  const matrix = baseline.buildMatrix()
  for (const capture of manifest.captures) {
    const entry = matrix.find(entry => gate.cellKey(entry.pageKey, entry.width, entry.theme) === gate.captureCellKey(capture))
    Object.assign(capture, { auth: entry.auth, stagingCommitSha: manifest.stagingCommitSha, commitShaSource: 'env' })
    capture.png.fullPage = true
    if (entry.auth === 'signed-in') capture.loginDiagnostics = {
      identityOk: true, identityIdMatch: true, identityEmailMatch: true,
      identityRoleLearner: true, sessionCookiePresent: true, identitySource: 'users-me',
    }
  }
  const changed = manifest.captures.find(capture => gate.captureCellKey(capture) === cell)
  fs.writeFileSync(path.join(f.dir, 'accepted', changed.screenshot), incorporated)
  changed.png.sha256 = sha(incorporated)
  const manifestPath = path.join(f.dir, 'accepted', 'manifest.json')
  const raw = JSON.stringify(manifest)
  fs.writeFileSync(manifestPath, raw)
  const reviewedPair = { cell, reason: 'reviewed exact pair', evidenceRef: 'synthetic://reviewed',
    baselinePngSha256: sha(original), candidatePngSha256: sha(incorporated) }
  const oldPolicy = { ...legacyAllowlist(f.pointer.manifestSha256), entries: [reviewedPair] }
  fs.writeFileSync(f.inputs.allowlistPath, JSON.stringify(oldPolicy))
  const parity = gate.evaluateVisualDiff({ cell, baselineBuf: original, candidateBuf: incorporated, allowlistEntries: oldPolicy.entries })
  assert.equal(parity.status, 'pass')
  assert.equal(parity.allowed, true)
  const result = require('./chi9-rebaseline.cjs').rebaseline({
    'rebind-allowlist-to': manifestPath, expectedLearnerId: 6,
    allowlist: f.inputs.allowlistPath, audit: path.join(f.dir, 'rebind-audit.json'), reason: 'synthetic-rebind',
  })
  assert.equal(result.ok, true, JSON.stringify(result.errors))
  const policyAfter = JSON.parse(fs.readFileSync(f.inputs.allowlistPath, 'utf8'))
  assert.deepEqual(policyAfter.entries, oldPolicy.entries)
  assert.deepEqual(policyAfter.inheritedBaselineExplanations, oldPolicy.inheritedBaselineExplanations)
  fs.writeFileSync(f.inputs.pointerPath, JSON.stringify({ ...f.pointer, manifestSha256: sha(Buffer.from(raw)) }))
  const loaded = gate.loadAndValidateInputs(f.inputs)
  assert.equal(loaded.ok, true, JSON.stringify(loaded.failures))
  const compare = candidateBuf => gate.evaluateVisualDiff({ cell, baselineBuf: loaded.baselineFiles.get(cell).buffer,
    candidateBuf, allowlistEntries: loaded.allowlist.entries })
  assert.equal(compare(incorporated).status, 'pass')
  assert.equal(compare(original).status, 'fail')
  assert.equal(compare(novel).status, 'fail')
})

test('google registration gate check fails closed without runtime prerequisites', async () => {
  assert.equal(gate.googleQaPrerequisites({}).includes('mock-flag'), true)
  const result = await gate.runGoogleRegistrationCheck({
    env: {BASE_URL: gate.STAGING_ORIGIN},
    lifecycle: async () => { throw new Error('lifecycle must not run without prerequisites') },
  })
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'google-qa-prerequisites-missing')
  for (const marker of ['run-id', 'db-host-proof', 'admin-credentials']) assert.ok(result.missing.includes(marker), marker)
  // Course, capture-file and Render bridge prerequisites are gone.
  for (const legacy of ['course-id', 'capture-dir', 'capture-transport', 'fixture-bridge']) {
    assert.equal(result.missing.includes(legacy), false, legacy)
  }
})

test('google registration check rejects a non-staging origin before lifecycle work', async () => {
  const result = await gate.runGoogleRegistrationCheck({
    env: {BASE_URL: 'https://example.invalid'},
    lifecycle: async () => { throw new Error('must not run') },
  })
  assert.deepEqual(result, {ok: false, reason: 'google-origin-not-staging'})
})

test('google registration check propagates pass and failure into the gate verdict', async () => {
  const env = {
    BASE_URL: 'https://course-hub-private-preview.onrender.com/', APP_ENV: 'staging', QA_GOOGLE_MOCK_ENABLED: 'true',
    RENDER_SERVICE_ID: 'srv-dc3hk5gu01pc73emb7n0', QA_GOOGLE_RUN_ID: 'c'.repeat(32),
    QA_VERIFIED_STAGING_DB_HOST: 'staging.invalid', QA_PRODUCTION_DB_HOST: 'production.invalid',
    TEST_USER_EMAIL: 'synthetic@example.invalid', TEST_USER_PASSWORD: 'synthetic-only',
  }
  assert.deepEqual(gate.googleQaPrerequisites(env), [])
  const fail = await gate.runGoogleRegistrationCheck({env, lifecycle: async () => ({ok: false, reason: 'state-nonzero'})})
  assert.deepEqual(fail, {ok: false, reason: 'state-nonzero'})
  const pass = await gate.runGoogleRegistrationCheck({env, lifecycle: async () => ({
    ok: true, entries: 2, counts: qaCounts(0, 2), identities: [], repeat: {sameId: true, additionalUsers: 0}, deny: {enrollments: 403},
  })})
  assert.equal(pass.ok, true)
  assert.deepEqual(pass.counts, qaCounts(0, 2))
  assert.deepEqual(pass.deny, {enrollments: 403})
  const exception = await gate.runGoogleRegistrationCheck({env, lifecycle: async () => { throw new Error('boom') }})
  assert.deepEqual(exception, {ok: false, reason: 'google-registration-exception'})
})

test('google registration HTTP allowlist rejects course, consent, coupon, payment, mail and Render requests', () => {
  const origin = httpRegistration.STAGING_ORIGIN
  const allowed = [
    ['POST', '/auth/google/attempt?next=%2Fcourses%2Fmasa-banishima%2Fconsent'],
    ['GET', '/auth/google/callback?state=' + 'A'.repeat(43) + '&code=' + encodeURIComponent('kod134-qa-code.login.' + 'a'.repeat(32) + '.' + 'A'.repeat(43))],
    ['GET', '/api/users/me?depth=0'],
    ['GET', '/api/users?where[id][equals]=7&depth=0&limit=2&select[id]=true'],
    ['GET', '/api/enrollments?where[user][equals]=7&depth=0&limit=2&select[id]=true'],
    ['GET', '/api/course-consents?where[email][equals]=' + encodeURIComponent('ab@example.invalid') + '&depth=0&limit=2&select[id]=true'],
    ['GET', '/api/coupon-redemptions?where[user][equals]=7&depth=0&limit=2'],
    ['GET', '/api/payments?where[user][equals]=7&depth=0&limit=2'],
    ['GET', '/api/email-sends?where[user][equals]=7&depth=0&limit=2'],
    ['POST', '/api/users/login'],
  ]
  for (const [method, path] of allowed) assert.equal(httpRegistration.requestAllowed(method, new URL(origin + path)), true, method + ' ' + path)
  const refused = [
    ['GET', '/api/courses'], ['GET', '/api/courses?where[id][equals]=1'], ['GET', '/learn/1'],
    ['POST', '/courses/masa-banishima/consent/submit'], ['GET', '/api/coupons'], ['GET', '/api/payments?where[course][equals]=1'],
    ['POST', '/api/enrollments'], ['DELETE', '/api/users/7'], ['PATCH', '/api/users/7'],
    ['GET', '/api/users'], ['GET', '/api/enrollments'], ['GET', '/api/users?where[email][equals]=x&where[course][equals]=1'],
    ['GET', '/api/course-consents?where[user][equals]=7'], ['POST', '/admin/login'],
    ['GET', 'https://api.render.com/v1/services'], ['POST', 'https://api.render.com/v1/services/srv/jobs'],
  ]
  for (const [method, path] of refused) {
    const url = path.startsWith('https://') ? new URL(path) : new URL(origin + path)
    assert.equal(httpRegistration.requestAllowed(method, url), false, method + ' ' + path)
  }
  assert.equal(httpRegistration.requestAllowed('GET', new URL('https://gameofcreation.tech/api/users?where[id][equals]=7')), false)
  assert.equal(httpRegistration.checkOrigin(origin).ok, true)
  for (const origin of ['https://gameofcreation.tech', 'https://course-hub-private-preview.onrender.com.evil.invalid', 'http://127.0.0.1:8866']) {
    assert.equal(httpRegistration.checkOrigin(origin).ok, false, origin)
  }
})


test('google registration helpers reject production, lookalike and loopback origins and mask identity', () => {
  const registration = require('./google-registration.cjs')
  for (const origin of ['https://gameofcreation.tech', 'https://course-hub-private-preview.onrender.com.evil.invalid',
    'https://evil-course-hub-private-preview.onrender.com', 'http://127.0.0.1:8866', 'http://localhost:3000']) {
    assert.equal(registration.checkQaOrigin(origin).ok, false, origin)
  }
  assert.equal(registration.checkQaOrigin(registration.QA_ORIGIN).ok, true)
  const runID = 'd'.repeat(32)
  const state = 'A'.repeat(43)
  assert.equal(registration.mockCode(runID, 'login', state), 'kod134-qa-code.login.' + runID + '.' + state)
  assert.throws(() => registration.mockCode(runID, 'admin', state))
  assert.throws(() => registration.mockCode('short', 'login', state))
  const address = ['abcd', 'example.invalid'].join('@')
  assert.equal(registration.maskEmail(address), 'ab***@example.invalid')
  assert.equal(registration.maskEmail('').includes('@'), false)
})

function qaCounts(state, users) { return {users, enrollments: state, consents: state, redemptions: state, payments: state, sends: 0} }

test('content theme regression blocks the gate before baseline and registration', async () => {
  const f = fixture()
  let baselineCalls = 0
  const h = offlineGate(f, () => baselineCalls++, 'FAIL')
  await h.gate.main(h.args)
  assert.equal(h.fakeProcess.exitCode, 2)
  assert.equal(baselineCalls, 0)
  const saved = JSON.parse(fs.readFileSync(path.join(f.candidateDir, 'gate-result.json')))
  assert.equal(saved.reason, 'content-theme-regression')
  assert.equal(saved.checks.find(c => c.name === 'content-theme').ok, false)
})

test('selected lesson supplemental failure keeps visual and axe evidence intact', () => {
  const f = fixture()
  const capture = f.candidateManifest.captures.find(c => c.pageKey === 'signed-in-video-course')
  capture.observed.selectedLesson = {ok: false, failures: [{state: 'selected-hover', reason: 'color-contrast'}]}
  const result = f.evaluate()
  const key = gate.captureCellKey(capture)
  assert.ok(result.errors.includes(`candidate-selected-lesson-contrast:${key}`))
  assert.equal(result.axeResults.find(c => c.cell === key).status, 'pass')
  assert.equal(result.visualResults.find(c => c.cell === key).status, 'pass')
  assert.equal(result.ok, false)
})


test('mandatory enrollment result fails the actual gate before other browser work', async () => {
  for (const result of [{ok: false}, {ok: true}, 'throw']) {
    const f = fixture()
    let captures = 0
    const h = offlineGate(f, () => captures++, 'OK', result)
    await h.gate.main(h.args)
    assert.equal(h.fakeProcess.exitCode, gate.EXIT_REGRESSION)
    assert.equal(captures, 0)
    const report = JSON.parse(fs.readFileSync(path.join(f.candidateDir, 'gate-result.json')))
    assert.equal(report.reason, 'enrollment-e2e-failed')
    assert.equal(report.checks.find(c => c.name === 'enrollment-e2e').ok, false)
  }
})


// Exercise the real gate orchestration with mocked fetch, not detached counters.
for (const status of [200, 401, 403, 429]) test(`orchestrated phase path shares sessions with admin read status ${status}`, async () => {
  const f = fixture()
  const mock = require('../../tests/fixtures/runner-session.cjs').fixture({
    readStatus: (_, headers) => status === 401 && headers.get('Authorization') !== 'JWT fixture-token-1' ? 200 : status,
  })
  const phase = async (options, name, admin = false) => {
    assert.equal(options.runnerSession, mock.session)
    mock.log.phases.push(name)
    const ctx = mock.context()
    if (admin) await options.runnerSession.bindAdmin(ctx)
    else {
      await options.runnerSession.attachGate(ctx)
      assert.deepEqual((await ctx.cookies()).map(c => c.name), ['__Host-staging-gate'])
    }
  }
  const read = () => mock.session.readTransport({method: 'GET', url: gate.STAGING_ORIGIN + '/api/users?where[email][equals]=owned@example.invalid'})
  const h = offlineGate(f, async options => {
    for (let i = 0; i < 4; i++) await phase(options, 'visual-admin', true)
    const reads = await Promise.all([read(), read()])
    return reads.every(result => result.status === 200)
  }, 'OK', undefined, {
    session: mock.session,
    enrollment: async options => {
      await phase(options, 'enrollment')
      await mock.session.admin()
      const address = require('./google-registration.cjs').syntheticEmail(require('./google-registration.cjs').newRunID(), 'login')
      // Repeat callback of the same subject must not introduce another identity.
      const cookie = (await mock.session.gateCookies())[0]
      for (let i = 0; i < 2; i++) await mock.fetchImpl(new URL(gate.STAGING_ORIGIN + '/auth/google/callback?' + new URLSearchParams({code: address})),
        {method: 'GET', headers: {Cookie: `${cookie.name}=${cookie.value}`}, redirect: 'manual', signal: AbortSignal.timeout(60000)})
      return {ok: true, counts: {enrollments: 1, repeatEnrollments: 1, completedLessons: 2, screenshots: 16}}
    },
    content: options => phase(options, 'content-theme'),
    shell: options => phase(options, 'site-shell'),
  })
  await h.gate.main(h.args)
  assert.equal(h.fakeProcess.exitCode, [403, 429].includes(status) ? 2 : 0)
  assert.deepEqual(mock.log.phases, ['enrollment', 'content-theme', ...Array(4).fill('visual-admin')])
  assert.equal(mock.log.gate, 1)
  assert.equal(mock.log.admin, status === 401 ? 2 : 1)
  assert.equal(mock.log.identities.size, 1)
  const report = JSON.parse(fs.readFileSync(path.join(f.candidateDir, 'gate-result.json')))
  assert.equal(report.summary.cells, 48)
  assert.equal(report.enrollment.counts.screenshots, 16)
  assert.equal(report.googleRegistration, undefined)
})

test('orchestrated gate with real enrollment lifecycle and shared session uses exactly one synthetic learner', {
  timeout: 90000, skip: process.env.ENROLLMENT_BROWSER_FIXTURES !== 'true',
}, async () => {
  const {chromium} = require('playwright')
  const browser = await chromium.launch({...require('./browser-launch.cjs').chromiumLaunchOptions(), args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://127.0.0.1:9']})
  try {
    const f = fixture()
    const liveFixture = require('../../tests/fixtures/enrollment-browser.cjs').fixture(browser, {gated: true, video: true, targets: true})
    const mock = require('../../tests/fixtures/runner-session.cjs').fixture({appFetch: liveFixture.fetchImpl})
    const phases = []
    const h = offlineGate(f, async options => {
      phases.push('visual')
      for (let i = 0; i < 4; i++) {
        const ctx = await browser.newContext()
        try {await options.runnerSession.bindAdmin(ctx)} finally {await ctx.close()}
      }
    }, 'OK', undefined, {
      session: mock.session,
      enrollment: async options => {
        phases.push('enrollment')
        return require('./enrollment-e2e.cjs').runEnrollmentE2E({...options, browser: liveFixture.browser,
          env: {...options.env, ...mock.env, RENDER_EXTERNAL_HOSTNAME: new URL(gate.STAGING_ORIGIN).hostname,
            EMAIL_TRANSPORT: 'capture', EMAIL_CAPTURE_DIR: '/fixture/private', EMAIL_SENDING_ENABLED: 'false'}})
      },
      content: async options => {
        phases.push('content-theme')
        const ctx = await browser.newContext()
        try {
          await options.runnerSession.attachGate(ctx)
          assert.deepEqual((await ctx.cookies()).map(c => c.name), ['__Host-staging-gate'])
        } finally {await ctx.close()}
      },
    })
    await h.gate.main(h.args)
    const report = JSON.parse(fs.readFileSync(path.join(f.candidateDir, 'gate-result.json')))
    assert.equal(h.fakeProcess.exitCode, 0, report.reason)
    assert.deepEqual(phases, ['enrollment', 'content-theme', 'visual'])
    assert.equal(mock.log.gate, 1)
    assert.equal(mock.log.admin, 1)
    assert.equal(new Set(liveFixture.log.identities).size, 1)
    assert.equal(liveFixture.log.identities.length, 2)
    assert.equal(liveFixture.log.screenshots, 16)
    assert.equal(liveFixture.log.gate.browserPosts, 0)
    assert.equal(liveFixture.log.gate.transportPosts, 0)
    assert.deepEqual(liveFixture.log.escapedTargets, [])
    assert.equal(liveFixture.log.requests.filter(r => r.method === 'POST' && /(?:test-login|users\/login)$/.test(r.path)).length, 0)
    assert.equal(mock.session.withLearnerIdentity(identity => identity.id), 20)
    assert.ok(!JSON.stringify(report).includes('__Host-tds-google-session'))
  } finally {await browser.close()}
})

test('orchestrator reports zero attempts on prerequisite refusal', async () => {
  const report = await gate.runGate({target: 'production', baseUrl: gate.STAGING_ORIGIN})
  assert.deepEqual(report.session, {gateLoginAttempts: 0, adminLoginAttempts: 0,
    readiness: {status: 'not-started', elapsedMs: 0, samples: []}})
})

for (const stage of ['warmup', 'gate', 'admin', 'enrollment', 'content']) test(`orchestrator preserves safe metrics on ${stage} failure`, async () => {
  const f = fixture()
  const mock = require('../../tests/fixtures/runner-session.cjs').fixture(
    stage === 'warmup' ? {healthStatus: 503} : stage === 'gate' ? {gateStatus: 429} : stage === 'admin' ? {loginStatus: [429]} : {})
  const h = offlineGate(f, () => {}, stage === 'content' ? 'FAIL' : 'OK', undefined, {
    session: mock.session,
    enrollment: async () => {
      await mock.session.admin()
      return {ok: stage !== 'enrollment', counts: {enrollments: 1, repeatEnrollments: 1, completedLessons: 2, screenshots: 16}}
    },
  })
  await h.gate.main(h.args)
  const report = JSON.parse(fs.readFileSync(path.join(f.candidateDir, 'gate-result.json')))
  assert.deepEqual(report.session, mock.session.metrics())
  assert.equal(report.session.gateLoginAttempts, mock.log.gate)
  assert.equal(report.session.adminLoginAttempts, mock.log.admin)
  assert.equal(report.status, 'fail')
  assert.ok(report.session.readiness.samples.length >= 3)
})

test('wrapper shell mode shares the session and requests only public coverage', async () => {
  const f = fixture()
  const mock = require('../../tests/fixtures/runner-session.cjs').fixture()
  let shells = 0
  const h = offlineGate(f, () => {}, 'OK', undefined, {session: mock.session,
    shell: async options => {shells++; assert.equal(options.runnerSession, mock.session); assert.equal(options.publicOnly, true)},
  })
  await h.gate.main([...h.args, '--site-shell', 'true'])
  assert.equal(h.fakeProcess.exitCode, 0)
  assert.equal(shells, 1)
})


test('gate-result and stdout preserve sanitized enrollment failure diagnostics', async () => {
  const privateText = 'private@example.invalid https://example.invalid/?code=private Bearer private'
  for (const [result, expected] of [
    [{ok: false, step: 'enrollment-row', reason: 'collection-count-or-pagination', raw: privateText},
      {step: 'enrollment-row', reason: 'collection-count-or-pagination'}],
    [{ok: false, step: privateText, reason: privateText},
      {step: 'enrollment-lifecycle', reason: 'enrollment-browser-failed'}],
    [null, {step: 'enrollment-lifecycle', reason: 'enrollment-result-invalid'}],
    [{ok: true}, {step: 'enrollment-lifecycle', reason: 'enrollment-result-invalid'}],
    ['throw', {step: 'enrollment-lifecycle', reason: 'enrollment-lifecycle-exception'}],
  ]) {
    const f = fixture()
    let captures = 0
    const h = offlineGate(f, () => captures++, 'OK', result)
    await h.gate.main(h.args)
    const raw = fs.readFileSync(path.join(f.candidateDir, 'gate-result.json'), 'utf8')
    const report = JSON.parse(raw)
    assert.equal(report.reason, 'enrollment-e2e-failed')
    assert.deepEqual(report.enrollment, {ok: false, reason: 'enrollment-e2e-failed', diagnostic: expected})
    assert.deepEqual(JSON.parse(h.output.join('')).enrollment.diagnostic, expected)
    assert.equal(raw.includes(privateText), false)
    assert.equal(h.output.join('').includes(privateText), false)
    assert.equal(captures, 0)
    assert.equal(h.fakeProcess.exitCode, gate.EXIT_REGRESSION)
  }
})
