'use strict'

// Offline tests for the CHI-9 re-baseline operator CLI. Synthetic data only:
// no staging, browser, network, credentials or installed-policy writes. Every
// fixture is retained under a job-local temp directory (no cleanup/unlink).

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawnSync } = require('node:child_process')

const cli = require('./chi9-rebaseline.cjs')
const gate = require('./chi9-post-deploy-gate.cjs')
const baseline = require('./visual-baseline.cjs')

const COMMIT = 'b'.repeat(40)
const EMAIL = 'synthetic-learner@example.invalid'
const sha = (value) => crypto.createHash('sha256').update(Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8')).digest('hex')
const pngFixture = () => baseline.encodePngForTest({ width: 2, height: 2, colorType: 6, colorAt: () => [10, 20, 30, 255] })

function makeFixture({ withBinding = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chi9-rebaseline-'))
  const baselineDir = path.join(dir, 'rebaseline')
  fs.mkdirSync(path.join(baselineDir, 'baseline'), { recursive: true })
  const bytes = pngFixture()
  const binding = baseline.buildCaptureIdentity({ expectedLearnerId: 6, identityVerified: true })
  const loginDiagnostics = {
    stage: 'authenticated', identitySource: 'users-me', identityOk: true,
    identityIdMatch: true, identityEmailMatch: true, identityRoleLearner: true,
    sessionCookiePresent: true, ok: true,
  }
  const captures = baseline.buildMatrix().map((entry) => {
    const key = gate.cellKey(entry.pageKey, entry.width, entry.theme)
    const screenshot = `baseline/${key}.png`
    fs.writeFileSync(path.join(baselineDir, screenshot), bytes)
    return {
      pageKey: entry.pageKey, width: entry.width, requestedTheme: entry.theme,
      auth: entry.auth, screenshot,
      png: { sha256: sha(bytes), fullPage: true, width: 2, height: 2 },
      ok: true, reasons: [], gap: null,
      stagingCommitSha: COMMIT, commitShaSource: 'env',
      loginDiagnostics: entry.auth === 'signed-in' ? JSON.parse(JSON.stringify(loginDiagnostics)) : null,
    }
  })
  const manifest = {
    schemaVersion: 1, timestamp: '2026-12-12T00:00:00.000Z',
    stagingCommitSha: COMMIT, commitShaRequired: true, commitShaOk: true, commitShaSource: 'env',
    screenshotKind: 'fullPage', captureIdentity: binding, captures, gaps: [],
  }
  const manifestPath = path.join(baselineDir, 'manifest.json')
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
  const manifestSha = sha(fs.readFileSync(manifestPath))

  const cell = gate.cellKey('signed-in-learn', 390, 'light')
  const entry = {
    cell, reason: 'synthetic reviewed pair', evidenceRef: 'synthetic://pair',
    baselinePngSha256: sha(bytes), candidatePngSha256: sha(bytes),
  }
  const inherited = [{ cell, reason: 'synthetic inherited note', evidenceRef: 'synthetic://inherited' }]
  const oldPolicy = { schemaVersion: 1, baselineManifestSha256: 'a'.repeat(64), inheritedBaselineExplanations: inherited, entries: [entry] }
  if (withBinding) oldPolicy.captureIdentity = baseline.buildCaptureIdentity({ expectedLearnerId: 6, identityVerified: true })
  const policyPath = path.join(dir, 'chi9-visual-allowlist.json')
  fs.writeFileSync(policyPath, JSON.stringify(oldPolicy, null, 2))
  fs.chmodSync(policyPath, 0o640)
  const auditPath = path.join(dir, 'rebaseline-audit.json')

  return { dir, baselineDir, manifestPath, manifest, manifestSha, policyPath, auditPath, oldPolicy, bytes, binding }
}

function writeManifest(f, mutate) {
  const next = structuredClone(f.manifest)
  if (mutate) mutate(next)
  fs.writeFileSync(f.manifestPath, JSON.stringify(next, null, 2))
  return next
}

function validArgs(f, overrides = {}) {
  return {
    'rebind-allowlist-to': f.manifestPath,
    'expected-learner-id': '6',
    allowlist: f.policyPath,
    reason: 'job-CHI9-S5F-rebaseline',
    audit: f.auditPath,
    ...overrides,
  }
}

test('parseArgs: all required flags and a strict learner id are accepted', () => {
  const f = makeFixture()
  const parsed = cli.parseArgs(['--rebind-allowlist-to', f.manifestPath, '--expected-learner-id', '6',
    '--allowlist', f.policyPath, '--reason', 'job-1', '--audit', f.auditPath])
  assert.equal(parsed.ok, true)
  assert.equal(parsed.value.expectedLearnerId, 6)
  assert.equal(parsed.value.reason, 'job-1')
})

test('parseArgs: missing, duplicate, unknown and valueless options are refused', () => {
  const f = makeFixture()
  const base = ['--rebind-allowlist-to', f.manifestPath, '--expected-learner-id', '6',
    '--allowlist', f.policyPath, '--reason', 'job-1', '--audit', f.auditPath]
  assert.equal(cli.parseArgs([]).ok, false)
  for (const flag of ['--rebind-allowlist-to', '--expected-learner-id', '--allowlist', '--reason', '--audit']) {
    const idx = base.findIndex((item) => item === flag)
    assert.equal(cli.parseArgs(base.slice(0, idx).concat(base.slice(idx + 2))).ok, false, flag)
    assert.equal(cli.parseArgs(base.concat([flag, 'extra'])).ok, false, `${flag} duplicate`)
  }
  assert.equal(cli.parseArgs(base.concat(['--network', 'live'])).ok, false)
  assert.equal(cli.parseArgs(base.concat(['--audit'])).ok, false)
})

test('parseArgs: strict integer parsing and privacy-safe reason', () => {
  const f = makeFixture()
  const argvFor = (id, reason = 'job-1') => ['--rebind-allowlist-to', f.manifestPath, '--expected-learner-id', id,
    '--allowlist', f.policyPath, '--reason', reason, '--audit', f.auditPath]
  assert.equal(cli.parseArgs(argvFor('6')).ok, true)
  for (const bad of ['', ' ', '06', '+6', '-6', '6.0', '6e0', '0x6', ' 6', '6 ', '7', 'abc', [6], '9007199254740992']) {
    assert.equal(cli.parseArgs(argvFor(bad)).ok, false, String(bad))
  }
  for (const badReason of ['', '   ', `${EMAIL}`, 'job\nwith-control', 'a'.repeat(201)]) {
    assert.equal(cli.parseArgs(argvFor('6', badReason)).ok, false, String(badReason))
  }
})

test('validateRebaselineManifest: a complete synthetic re-baseline manifest passes', () => {
  const f = makeFixture()
  const result = cli.validateRebaselineManifest({ manifestPath: f.manifestPath })
  assert.equal(result.ok, true, JSON.stringify(result.errors))
  assert.equal(result.manifestSha256, f.manifestSha)
  assert.deepEqual(result.captureIdentity, f.binding)
  assert.equal(result.integrity.files.size, 48)
})

for (const [name, mutate, expected] of [
  ['missing binding', (m) => { delete m.captureIdentity }, 'capture-identity-missing'],
  ['wrong binding id', (m) => { m.captureIdentity.expectedLearnerId = 2 }, 'capture-identity-learner-id-mismatch'],
  ['unverified binding', (m) => { m.captureIdentity.identityVerified = false }, 'rebaseline-identity-unverified'],
  ['wrong commit sha', (m) => { m.stagingCommitSha = 'short' }, 'rebaseline-commit-sha-invalid'],
  ['commit not required', (m) => { m.commitShaRequired = false }, 'rebaseline-commit-not-required'],
  ['commit not ok', (m) => { m.commitShaOk = false }, 'rebaseline-commit-not-ok'],
  ['viewport screenshot kind', (m) => { m.screenshotKind = 'viewport' }, 'rebaseline-screenshot-kind-not-full-page'],
  ['per-cell not fullPage', (m) => { m.captures[0].png.fullPage = false }, 'rebaseline-capture-not-full-page'],
  ['duplicate cell', (m) => { m.captures[1] = structuredClone(m.captures[0]) }, 'duplicate-cells'],
  ['partial matrix', (m) => { m.captures.pop() }, 'captures-length'],
  ['failed capture', (m) => { m.captures[1].ok = false; m.captures[1].reasons = ['capture-error'] }, 'capture-not-ok'],
  ['commit disagreement', (m) => { m.captures[1].stagingCommitSha = 'c'.repeat(40) }, 'commit-sha-disagreement'],
  ['unsafe PNG path', (m) => { m.captures[1].screenshot = '../outside.png' }, 'path-unsafe'],
  ['missing learner identity', (m) => { m.captures.find(c => c.auth === 'signed-in').loginDiagnostics = null }, 'learner-identity-unverified'],
  ['failed learner identity', (m) => { m.captures.find(c => c.auth === 'signed-in').loginDiagnostics.identityOk = false }, 'learner-identity-unverified'],
]) test(`validateRebaselineManifest rejects: ${name}`, (t) => {
  const f = makeFixture()
  writeManifest(f, mutate)
  const result = cli.validateRebaselineManifest({ manifestPath: f.manifestPath })
  assert.equal(result.ok, false)
  assert.ok(result.errors.some((error) => error.includes(expected)), JSON.stringify(result.errors))
  t.diagnostic(`retained fixture: ${f.dir}`)
})

test('validateRebaselineManifest rejects malformed JSON and PNG hash/integrity drift', () => {
  const f = makeFixture()
  fs.writeFileSync(f.manifestPath, '{ not json')
  assert.equal(cli.validateRebaselineManifest({ manifestPath: f.manifestPath }).ok, false)

  const g = makeFixture()
  const capture = g.manifest.captures[0]
  fs.writeFileSync(path.join(g.baselineDir, capture.screenshot), Buffer.from('not-a-png'))
  const bad = cli.validateRebaselineManifest({ manifestPath: g.manifestPath })
  assert.equal(bad.ok, false)
  assert.ok(bad.errors.some((error) => error.includes('screenshot-sha256-mismatch')))
})

test('validateRebaselineManifest rejects symlinked PNG files', () => {
  const f = makeFixture()
  const capture = f.manifest.captures[0]
  const target = path.join(f.baselineDir, capture.screenshot)
  fs.renameSync(target, target + '.real')
  fs.symlinkSync(target + '.real', target)
  const result = cli.validateRebaselineManifest({ manifestPath: f.manifestPath })
  assert.equal(result.ok, false)
  assert.ok(result.errors.some((error) => error.includes('png-not-regular')))
})

test('rebaseline: successful additive rebind preserves entries and inherited explanations exactly', () => {
  const f = makeFixture()
  const modeBefore = fs.statSync(f.policyPath).mode & 0o777
  const result = cli.rebaseline(validArgs(f))
  assert.equal(result.ok, true, JSON.stringify(result.errors))
  const after = JSON.parse(fs.readFileSync(f.policyPath, 'utf8'))
  assert.equal(after.baselineManifestSha256, f.manifestSha)
  assert.notEqual(after.baselineManifestSha256, f.oldPolicy.baselineManifestSha256)
  assert.deepEqual(after.entries, f.oldPolicy.entries)
  assert.deepEqual(after.inheritedBaselineExplanations, f.oldPolicy.inheritedBaselineExplanations)
  assert.deepEqual(after.captureIdentity, f.binding)
  assert.equal(Object.keys(after).sort().join(','), 'baselineManifestSha256,captureIdentity,entries,inheritedBaselineExplanations,schemaVersion')
  assert.equal(fs.statSync(f.policyPath).mode & 0o777, modeBefore)

  const audit = JSON.parse(fs.readFileSync(f.auditPath, 'utf8'))
  assert.equal(audit.kind, 'chi9-rebaseline')
  assert.equal(audit.status, 'published')
  assert.equal(audit.reason, 'job-CHI9-S5F-rebaseline')
  assert.equal(audit.commit, COMMIT)
  assert.equal(audit.sourceManifest, path.basename(f.manifestPath))
  assert.equal(audit.oldBaselineManifestSha256, f.oldPolicy.baselineManifestSha256)
  assert.equal(audit.newBaselineManifestSha256, f.manifestSha)
  assert.equal(audit.oldCaptureIdentity, null)
  assert.deepEqual(audit.newCaptureIdentity, f.binding)
  assert.equal(typeof audit.oldPolicySha256, 'string')
  assert.equal(typeof audit.newPolicySha256, 'string')
  assert.equal(typeof audit.timestamp, 'string')
  assert.equal(JSON.stringify(audit).includes(EMAIL), false)
  assert.equal(JSON.stringify(audit).includes('payload-token'), false)
  assert.equal(fs.existsSync(result.tempPath), false)

  const integrity = cli.validateRebaselineManifest({ manifestPath: f.manifestPath })
  const gateCheck = gate.validateAllowlist(after, {
    expectedManifestSha256: f.manifestSha,
    baselineFiles: integrity.integrity.files,
    manifestIdentity: integrity.captureIdentity,
  })
  assert.equal(gateCheck.ok, true, JSON.stringify(gateCheck.errors))
})

test('rebaseline: an already-bound policy can be explicitly rebound to a validated binding', () => {
  const f = makeFixture({ withBinding: true })
  const result = cli.rebaseline(validArgs(f))
  assert.equal(result.ok, true, JSON.stringify(result.errors))
  const after = JSON.parse(fs.readFileSync(f.policyPath, 'utf8'))
  assert.deepEqual(after.captureIdentity, f.binding)
  assert.deepEqual(after.entries, f.oldPolicy.entries)
})

for (const [name, mutate, expected] of [
  ['wrong identity', (m) => { m.captureIdentity.expectedLearnerId = 2 }, 'learner-id-mismatch'],
  ['missing identity', (m) => { delete m.captureIdentity }, 'capture-identity-missing'],
  ['partial manifest', (m) => { m.captures.pop() }, 'captures-length'],
  ['wrong commit', (m) => { m.captures[1].stagingCommitSha = 'c'.repeat(40) }, 'commit-sha-disagreement'],
  ['non-fullPage', (m) => { m.captures[3].png.fullPage = false }, 'not-full-page'],
]) test(`rebaseline refuses and leaves policy bytes unchanged: ${name}`, (t) => {
  const f = makeFixture()
  const before = fs.readFileSync(f.policyPath, 'utf8')
  writeManifest(f, mutate)
  const result = cli.rebaseline(validArgs(f))
  assert.equal(result.ok, false)
  assert.ok(result.errors.some((error) => error.includes(expected)), JSON.stringify(result.errors))
  assert.equal(fs.readFileSync(f.policyPath, 'utf8'), before)
  assert.equal(fs.existsSync(f.auditPath), false)
  t.diagnostic(`retained fixture: ${f.dir}`)
})

test('rebaseline refuses an invalid legacy policy before writes', () => {
  const f = makeFixture()
  const broken = { ...f.oldPolicy, entries: [{ ...f.oldPolicy.entries[0], unknownKey: 'x' }] }
  fs.writeFileSync(f.policyPath, JSON.stringify(broken, null, 2))
  const before = fs.readFileSync(f.policyPath, 'utf8')
  const result = cli.rebaseline(validArgs(f))
  assert.equal(result.ok, false)
  assert.equal(fs.readFileSync(f.policyPath, 'utf8'), before)
  assert.equal(fs.existsSync(f.auditPath), false)
})

for (const [name, prepare] of [
  ['symlink target', (f) => {
    const real = f.policyPath + '.real'
    fs.renameSync(f.policyPath, real)
    fs.symlinkSync(real, f.policyPath)
  }],
  ['nonregular target', (f) => { fs.mkdirSync(path.join(f.dir, 'policy-dir')) }],
  ['audit path exists', (f) => { fs.writeFileSync(f.auditPath, 'prior evidence') }],
  ['audit directory missing', (f) => { /* preflight via a nonexistent dir below */ }],
]) test(`preflight refuses ${name} and leaves the original policy bytes unchanged`, (t) => {
  const f = makeFixture()
  const args = validArgs(f)
  if (name === 'audit directory missing') args.audit = path.join(f.dir, 'absent-audit-dir', 'audit.json')
  else prepare(f)
  if (name === 'nonregular target') args.allowlist = path.join(f.dir, 'policy-dir')
  const before = name === 'symlink target' ? null : fs.readFileSync(f.policyPath, 'utf8')
  const result = cli.rebaseline(args)
  assert.equal(result.ok, false)
  if (name === 'symlink target') {
    assert.ok(result.errors.includes('policy-symlink-refused'))
    assert.equal(fs.lstatSync(f.policyPath).isSymbolicLink(), true)
  } else if (name === 'nonregular target') {
    assert.ok(result.errors.includes('policy-not-regular'))
    assert.equal(fs.statSync(args.allowlist).isDirectory(), true)
  } else {
    assert.equal(fs.readFileSync(f.policyPath, 'utf8'), before)
  }
  t.diagnostic(`retained fixture: ${f.dir}`)
})

test('preflight refuses non-writable target and leaves the original policy bytes unchanged', (t) => {
  const f = makeFixture()
  const before = fs.readFileSync(f.policyPath, 'utf8')
  // Injected EACCES on the production W_OK check: root-independent, unlike a
  // chmod 0o400 fixture (root bypasses permission bits).
  const originalAccessSync = fs.accessSync
  const permissionError = Object.assign(new Error('permission denied'), { code: 'EACCES' })
  t.mock.method(fs, 'accessSync', (target, mode) => {
    if (path.resolve(String(target)) === path.resolve(f.policyPath) && mode === fs.constants.W_OK) throw permissionError
    return originalAccessSync(target, mode)
  })
  let result
  try {
    result = cli.rebaseline(validArgs(f))
  } finally {
    t.mock.restoreAll()
  }
  assert.equal(result.ok, false)
  assert.ok(result.errors.includes('policy-not-writable'), JSON.stringify(result.errors))
  assert.equal(fs.readFileSync(f.policyPath, 'utf8'), before)
  assert.equal(fs.existsSync(f.auditPath), false)
  t.diagnostic(`retained fixture: ${f.dir}`)
})

test('audit write failure leaves the original policy bytes unchanged', (t) => {
  const f = makeFixture()
  const auditDir = path.join(f.dir, 'audit-output')
  fs.mkdirSync(auditDir)
  const auditPath = path.join(auditDir, 'audit.json')
  const before = fs.readFileSync(f.policyPath, 'utf8')
  // Injected EACCES on the production audit open: root-independent, unlike a
  // chmod 0o500 directory fixture (root bypasses permission bits).
  const originalOpenSync = fs.openSync
  const permissionError = Object.assign(new Error('permission denied'), { code: 'EACCES' })
  t.mock.method(fs, 'openSync', (target, flags, mode) => {
    if (path.resolve(String(target)) === path.resolve(auditPath) && flags === 'wx') throw permissionError
    return originalOpenSync(target, flags, mode)
  })
  let result
  try {
    result = cli.rebaseline(validArgs(f, { audit: auditPath }))
  } finally {
    t.mock.restoreAll()
  }
  assert.equal(result.ok, false)
  assert.deepEqual(result.errors, ['audit-write-failed:EACCES'])
  assert.equal(fs.readFileSync(f.policyPath, 'utf8'), before)
  assert.equal(fs.existsSync(auditPath), false)
  t.diagnostic(`retained fixture: ${f.dir}`)
})

test('atomic write failure after temp creation retains the temporary file and leaves the target unchanged', () => {
  const f = makeFixture()
  // A directory target makes renameSync fail after the temp file is created, so
  // the refused temp evidence must remain in the same directory.
  const target = path.join(f.dir, 'atomic-target-dir')
  fs.mkdirSync(target)
  const result = cli.atomicWritePolicy({ policyPath: target, bytes: Buffer.from('new bytes'), mode: 0o640 })
  assert.equal(result.ok, false)
  assert.equal(fs.existsSync(result.tempPath), true)
  assert.equal(fs.statSync(target).isDirectory(), true)
})

test('CLI main refuses a malformed learner id with a nonzero exit and no writes', () => {
  const f = makeFixture()
  const before = fs.readFileSync(f.policyPath, 'utf8')
  const result = spawnSync(process.execPath, [require.resolve('./chi9-rebaseline.cjs'),
    '--rebind-allowlist-to', f.manifestPath, '--expected-learner-id', '06',
    '--allowlist', f.policyPath, '--reason', 'job-1', '--audit', f.auditPath],
  { encoding: 'utf8', timeout: 30000, env: { ...process.env, TMPDIR: os.tmpdir() } })
  assert.equal(result.status, 1)
  assert.match(result.stdout, /"status":"refused"/)
  assert.equal(fs.readFileSync(f.policyPath, 'utf8'), before)
  assert.equal(fs.existsSync(f.auditPath), false)
})

test('CLI main publishes a valid rebind with a zero exit', () => {
  const f = makeFixture()
  const result = spawnSync(process.execPath, [require.resolve('./chi9-rebaseline.cjs'),
    '--rebind-allowlist-to', f.manifestPath, '--expected-learner-id', '6',
    '--allowlist', f.policyPath, '--reason', 'job-2', '--audit', f.auditPath],
  { encoding: 'utf8', timeout: 30000, env: { ...process.env, TMPDIR: os.tmpdir() } })
  assert.equal(result.status, 0)
  assert.match(result.stdout, /"status":"pass"/)
  assert.equal(JSON.parse(fs.readFileSync(f.policyPath, 'utf8')).baselineManifestSha256, f.manifestSha)
})


for (const [label, failureAt, changed] of [
  ['initial audit', 1, false], ['policy', 2, true], ['final audit', 3, true],
]) test(`rebaseline reports ${label} directory fsync failure honestly`, (t) => {
  const f = makeFixture()
  const before = fs.readFileSync(f.policyPath, 'utf8')
  const originalSync = fs.fsyncSync
  let directories = 0
  t.mock.method(fs, 'fsyncSync', (fd) => {
    if (fs.fstatSync(fd).isDirectory() && ++directories === failureAt) {
      throw Object.assign(new Error('synthetic directory sync failure'), { code: 'EIO' })
    }
    return originalSync(fd)
  })
  let result
  try { result = cli.rebaseline(validArgs(f)) } finally { t.mock.restoreAll() }
  assert.equal(result.ok, false)
  assert.deepEqual(result.errors, [failureAt === 1 ? 'audit-directory-sync-failed'
    : failureAt === 2 ? 'atomic-write-directory-sync-failed'
      : 'audit-finalize:atomic-write-directory-sync-failed'])
  const after = fs.readFileSync(f.policyPath, 'utf8')
  const audit = JSON.parse(fs.readFileSync(f.auditPath, 'utf8'))
  if (changed) {
    assert.equal(result.policyPublished, true)
    assert.equal(JSON.parse(after).baselineManifestSha256, f.manifestSha)
  } else {
    assert.equal(result.policyPublished, undefined)
    assert.equal(after, before)
  }
  assert.equal(audit.status, failureAt === 3 ? 'published' : 'pending')
})

for (const phase of ['policy', 'final audit']) test(`rebaseline retains honest pending audit on ${phase} rename failure`, (t) => {
  const f = makeFixture()
  const before = fs.readFileSync(f.policyPath, 'utf8')
  const destination = phase === 'policy' ? f.policyPath : f.auditPath
  const originalRename = fs.renameSync
  t.mock.method(fs, 'renameSync', (source, target) => {
    if (path.resolve(target) === path.resolve(destination)) {
      throw Object.assign(new Error('synthetic rename failure'), { code: 'EIO' })
    }
    return originalRename(source, target)
  })
  let result
  try { result = cli.rebaseline(validArgs(f)) } finally { t.mock.restoreAll() }
  assert.equal(result.ok, false)
  assert.deepEqual(result.errors, [phase === 'policy' ? 'atomic-write-failed:EIO' : 'audit-finalize:atomic-write-failed:EIO'])
  assert.equal(JSON.parse(fs.readFileSync(f.auditPath, 'utf8')).status, 'pending')
  const after = fs.readFileSync(f.policyPath, 'utf8')
  if (phase === 'policy') {
    assert.equal(after, before)
    assert.equal(result.policyPublished, false)
  } else {
    assert.equal(result.policyPublished, true)
    assert.equal(JSON.parse(after).baselineManifestSha256, f.manifestSha)
  }
})
