'use strict'

// CHI-9 offline operator CLI. Rebinds the visual allow-list to a validated
// re-baseline manifest by changing ONLY baselineManifestSha256 and the optional
// captureIdentity binding. Entries and inheritedBaselineExplanations are copied
// byte-for-byte in structure and never widened. No browser, network, staging or
// installed-policy write happens implicitly: this file only runs when an
// operator invokes it explicitly with all required flags.
//
// Synthetic/offline fixtures only for tests. Validation precedes all writes;
// I/O failures retain evidence and report whether replacement already happened.

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const gate = require('./chi9-post-deploy-gate.cjs')
const baseline = require('./visual-baseline.cjs')

const REQUIRED_OPTIONS = ['rebind-allowlist-to', 'expected-learner-id', 'allowlist', 'reason', 'audit']

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (typeof arg !== 'string' || !arg.startsWith('--')) return { ok: false, reason: 'unexpected-argument' }
    const key = arg.slice(2)
    if (!REQUIRED_OPTIONS.includes(key)) return { ok: false, reason: `unknown-option:${key}` }
    const next = argv[i + 1]
    if (typeof next !== 'string' || next.startsWith('--')) return { ok: false, reason: `missing-value:${key}` }
    if (Object.prototype.hasOwnProperty.call(out, key)) return { ok: false, reason: `duplicate-option:${key}` }
    out[key] = next
    i++
  }
  const missing = REQUIRED_OPTIONS.filter((key) => !(key in out))
  if (missing.length) return { ok: false, reason: `missing-option:${missing.join(',')}` }
  const reason = validateReason(out.reason)
  if (!reason.ok) return { ok: false, reason: reason.reason }
  const id = baseline.parseExpectedLearnerIdFromEnv(out['expected-learner-id'])
  if (!id.ok) return { ok: false, reason: id.reason }
  if (id.value !== gate.EXPECTED_LEARNER_ID) return { ok: false, reason: 'expected-learner-id-not-dedicated-6' }
  return { ok: true, value: { ...out, reason: reason.value, expectedLearnerId: id.value } }
}

// A job id/reason is mandatory and is kept privacy-safe: no control characters
// and no email-like address may enter the audit record.
function validateReason(value) {
  if (typeof value !== 'string') return { ok: false, reason: 'reason-required' }
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 200 || /[\u0000-\u001f@]/.test(trimmed)) return { ok: false, reason: 'reason-invalid' }
  return { ok: true, value: trimmed }
}

function readJsonFile(filePath, label, { preserveRaw = false } = {}) {
  let raw
  try { raw = fs.readFileSync(path.resolve(String(filePath || '')), 'utf8') } catch {
    return { ok: false, errors: [`${label}-unreadable`] }
  }
  try {
    const value = JSON.parse(raw)
    return { ok: true, value, ...(preserveRaw ? { raw } : {}) }
  } catch {
    return { ok: false, errors: [`${label}-invalid-json`] }
  }
}

function canonicalBytes(value) {
  return Buffer.from(JSON.stringify(value, null, 2) + '\n', 'utf8')
}

function policySha256(rawBytes) {
  return gate.sha256Buffer(Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(String(rawBytes), 'utf8'))
}

/**
 * Validate a candidate re-baseline manifest entirely offline. Reuses the gate's
 * integrity validator for the 48-cell matrix, contained regular PNG paths,
 * hashes and PNG decoding, then adds the re-baseline-specific fullPage, commit,
 * capture-identity and actual learner-login evidence requirements.
 */
function validateRebaselineManifest({ manifestPath, expectedLearnerId = gate.EXPECTED_LEARNER_ID, manifest: suppliedManifest = null, raw: suppliedRaw = null }) {
  const errors = []
  const abs = path.resolve(String(manifestPath || ''))
  let manifest = suppliedManifest
  let raw = suppliedRaw
  if (manifest == null || raw == null) {
    const read = readJsonFile(abs, 'source-manifest', { preserveRaw: true })
    if (!read.ok) return { ok: false, errors: read.errors }
    manifest = read.value
    raw = read.raw
  }
  const manifestSha256 = policySha256(raw)
  const integrity = gate.validateBaselineIntegrity({ baselineDir: path.dirname(abs), manifest, manifestRawSha256: manifestSha256 })
  errors.push(...integrity.errors)

  const captures = Array.isArray(manifest && manifest.captures) ? manifest.captures : []
  if (manifest && manifest.screenshotKind !== 'fullPage') errors.push('rebaseline-screenshot-kind-not-full-page')
  for (const capture of captures) {
    const key = gate.captureCellKey(capture)
    if (capture && capture.png && capture.png.fullPage !== true) errors.push(`rebaseline-capture-not-full-page:${key}`)
  }

  if (!gate.isFullSha(manifest && manifest.stagingCommitSha)) errors.push('rebaseline-commit-sha-invalid')
  if (manifest && manifest.commitShaRequired !== true) errors.push('rebaseline-commit-not-required')
  if (manifest && manifest.commitShaOk !== true) errors.push('rebaseline-commit-not-ok')
  if (!manifest || typeof manifest.commitShaSource !== 'string'
    || ['', 'unavailable', 'local-unknown'].includes(manifest.commitShaSource)) {
    errors.push('rebaseline-commit-source-invalid')
  }
  for (const capture of captures) {
    const key = gate.captureCellKey(capture)
    if (capture.stagingCommitSha !== manifest.stagingCommitSha) errors.push(`rebaseline-commit-sha-disagreement:${key}`)
    if (capture.commitShaSource !== manifest.commitShaSource) errors.push(`rebaseline-commit-source-disagreement:${key}`)
  }

  const binding = baseline.validateCaptureIdentity(manifest && manifest.captureIdentity, { expectedLearnerId })
  if (!binding.ok) errors.push(...binding.errors.map((error) => `rebaseline-capture-identity:${error}`))
  else if (binding.value.identityVerified !== true) errors.push('rebaseline-identity-unverified')

  const expectedSignedIn = baseline.buildMatrix().filter((entry) => entry.auth === 'signed-in').length
  const signedIn = captures.filter((capture) => capture && capture.auth === 'signed-in')
  if (signedIn.length !== expectedSignedIn) errors.push('rebaseline-signed-in-cell-count')
  for (const capture of signedIn) {
    const key = gate.captureCellKey(capture)
    const d = capture.loginDiagnostics
    if (!d || d.identityOk !== true || d.identityIdMatch !== true
      || d.identityEmailMatch !== true || d.identityRoleLearner !== true
      || d.sessionCookiePresent !== true || !['login-json', 'users-me'].includes(d.identitySource)) {
      errors.push(`rebaseline-learner-identity-unverified:${key}`)
    }
  }

  for (const capture of captures) {
    const key = gate.captureCellKey(capture)
    const shot = capture && capture.screenshot
    if (typeof shot !== 'string') continue
    const absShot = gate.containedPath(path.dirname(abs), shot)
    if (!absShot) { errors.push(`rebaseline-png-path-unsafe:${key}`); continue }
    try {
      const stat = fs.lstatSync(absShot)
      if (!stat.isFile() || stat.isSymbolicLink()) errors.push(`rebaseline-png-not-regular:${key}`)
    } catch {
      errors.push(`rebaseline-png-missing:${key}`)
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    manifest,
    manifestSha256,
    captureIdentity: binding.ok ? binding.value : null,
    integrity,
  }
}

/** Build the new policy without changing entries or inherited explanations. */
function validateRebind({ oldPolicy, manifestValidation, expectedLearnerId = gate.EXPECTED_LEARNER_ID }) {
  const errors = []
  // Structural check of the legacy policy without cross-checking its old (or
  // absent) binding: the CLI is the controlled migration point that replaces
  // the binding, and must not silently accept a different one at runtime.
  const oldShape = { ...oldPolicy }
  delete oldShape.captureIdentity
  const oldValidation = gate.validateAllowlist(oldShape, {
    expectedManifestSha256: oldPolicy && oldPolicy.baselineManifestSha256,
  })
  if (!oldValidation.ok) errors.push(...oldValidation.errors.map((error) => `old-policy:${error}`))
  if (!manifestValidation.ok) errors.push('manifest-validation-failed')
  const newPolicy = oldPolicy && typeof oldPolicy === 'object' && !Array.isArray(oldPolicy)
    ? JSON.parse(JSON.stringify(oldPolicy)) : null
  if (!newPolicy) return { ok: false, errors, newPolicy: null }
  newPolicy.baselineManifestSha256 = manifestValidation.manifestSha256
  newPolicy.captureIdentity = manifestValidation.captureIdentity
    ? JSON.parse(JSON.stringify(manifestValidation.captureIdentity)) : null

  if (JSON.stringify(newPolicy.entries) !== JSON.stringify(oldPolicy.entries)) errors.push('rebind-entries-changed')
  if (JSON.stringify(newPolicy.inheritedBaselineExplanations) !== JSON.stringify(oldPolicy.inheritedBaselineExplanations)) {
    errors.push('rebind-inherited-changed')
  }
  const newValidation = gate.validateAllowlist(newPolicy, {
    expectedManifestSha256: manifestValidation.manifestSha256,
    baselineFiles: manifestValidation.integrity && manifestValidation.integrity.files,
    manifestIdentity: manifestValidation.captureIdentity,
  })
  if (!newValidation.ok) errors.push(...newValidation.errors.map((error) => `new-policy:${error}`))
  return { ok: errors.length === 0 && manifestValidation.ok && oldValidation.ok, errors, newPolicy }
}

function buildAuditRecord({ reason, manifestValidation, oldPolicyRawBytes, newPolicyBytes, policyPath, manifestPath, timestamp = new Date().toISOString() }) {
  const oldPolicy = JSON.parse(Buffer.from(oldPolicyRawBytes, 'utf8').toString('utf8'))
  return {
    schemaVersion: 1,
    kind: 'chi9-rebaseline',
    status: 'pending',
    timestamp: String(timestamp),
    reason,
    expectedLearnerId: manifestValidation.captureIdentity.expectedLearnerId,
    commit: manifestValidation.manifest.stagingCommitSha,
    sourceManifest: path.basename(path.resolve(String(manifestPath || ''))),
    policy: path.basename(path.resolve(String(policyPath || ''))),
    oldBaselineManifestSha256: oldPolicy.baselineManifestSha256 || null,
    newBaselineManifestSha256: manifestValidation.manifestSha256,
    oldPolicySha256: policySha256(oldPolicyRawBytes),
    newPolicySha256: policySha256(newPolicyBytes),
    oldCaptureIdentity: Object.prototype.hasOwnProperty.call(oldPolicy, 'captureIdentity') ? oldPolicy.captureIdentity : null,
    newCaptureIdentity: manifestValidation.captureIdentity,
    entryCount: Array.isArray(oldPolicy.entries) ? oldPolicy.entries.length : 0,
    inheritedExplanationCount: Array.isArray(oldPolicy.inheritedBaselineExplanations) ? oldPolicy.inheritedBaselineExplanations.length : 0,
  }
}

function preflightPolicyPath(policyPath) {
  const abs = path.resolve(String(policyPath || ''))
  let stat
  try { stat = fs.lstatSync(abs) } catch {
    return { ok: false, errors: ['policy-unreadable'] }
  }
  if (stat.isSymbolicLink()) return { ok: false, errors: ['policy-symlink-refused'] }
  if (!stat.isFile()) return { ok: false, errors: ['policy-not-regular'] }
  try { fs.accessSync(abs, fs.constants.W_OK) } catch {
    return { ok: false, errors: ['policy-not-writable'] }
  }
  try { fs.accessSync(path.dirname(abs), fs.constants.W_OK) } catch {
    return { ok: false, errors: ['policy-directory-not-writable'] }
  }
  const mode = stat.mode & 0o777
  if ((mode & 0o002) !== 0) return { ok: false, errors: ['policy-permissions-unsafe'] }
  return { ok: true, path: abs, mode }
}

function preflightAuditPath(auditPath, policyAbs) {
  const abs = path.resolve(String(auditPath || ''))
  if (abs === path.resolve(String(policyAbs || ''))) return { ok: false, errors: ['audit-path-is-policy'] }
  const dir = path.dirname(abs)
  let dirStat
  try { dirStat = fs.lstatSync(dir) } catch {
    return { ok: false, errors: ['audit-directory-missing'] }
  }
  if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) return { ok: false, errors: ['audit-directory-unsafe'] }
  try { fs.accessSync(dir, fs.constants.W_OK) } catch {
    return { ok: false, errors: ['audit-directory-not-writable'] }
  }
  try {
    const stat = fs.lstatSync(abs)
    if (stat.isSymbolicLink()) return { ok: false, errors: ['audit-path-symlink-refused'] }
    if (!stat.isFile()) return { ok: false, errors: ['audit-path-not-regular'] }
    return { ok: false, errors: ['audit-path-exists'] }
  } catch (err) {
    if (!err || err.code !== 'ENOENT') return { ok: false, errors: ['audit-path-unreadable'] }
  }
  return { ok: true, path: abs }
}

function fsyncDirectory(dir) {
  let fd
  try {
    fd = fs.openSync(dir, 'r')
    fs.fsyncSync(fd)
    return true
  } catch {
    return false
  } finally {
    if (fd != null) { try { fs.closeSync(fd) } catch {} }
  }
}

// Exclusive same-directory temporary file, preserved permissions, fsync before
// rename and a directory fsync afterwards. The temporary file is never deleted:
// on failure it remains as retained evidence.
function atomicWritePolicy({ policyPath, bytes, mode }) {
  const abs = path.resolve(String(policyPath || ''))
  const dir = path.dirname(abs)
  const tmp = path.join(dir, `.${path.basename(abs)}.chi9-rebaseline.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`)
  let fd = null
  try {
    fd = fs.openSync(tmp, 'wx', mode)
    fs.fchmodSync(fd, mode)
    fs.writeFileSync(fd, bytes)
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = null
    fs.renameSync(tmp, abs)
    if (!fsyncDirectory(dir)) return {
      ok: false, errors: ['atomic-write-directory-sync-failed'], tempPath: tmp, replaced: true,
    }
    return { ok: true, tempPath: tmp, directoryFsynced: true, replaced: true }
  } catch (err) {
    if (fd != null) { try { fs.closeSync(fd) } catch {} }
    return { ok: false, errors: [`atomic-write-failed:${err && err.code ? err.code : 'error'}`], tempPath: tmp }
  }
}

function writeAudit({ auditPath, bytes }) {
  const abs = path.resolve(String(auditPath || ''))
  let fd = null
  try {
    fd = fs.openSync(abs, 'wx', 0o600)
    fs.writeFileSync(fd, bytes)
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = null
    if (!fsyncDirectory(path.dirname(abs))) return { ok: false, errors: ['audit-directory-sync-failed'], path: abs }
    return { ok: true, path: abs, directoryFsynced: true }
  } catch (err) {
    if (fd != null) { try { fs.closeSync(fd) } catch {} }
    return { ok: false, errors: [`audit-write-failed:${err && err.code ? err.code : 'error'}`] }
  }
}

function rebaseline({ 'rebind-allowlist-to': manifestPath, allowlist, audit, reason, expectedLearnerId }) {
  const policyPreflight = preflightPolicyPath(allowlist)
  if (!policyPreflight.ok) return { ok: false, errors: policyPreflight.errors }
  const auditPreflight = preflightAuditPath(audit, policyPreflight.path)
  if (!auditPreflight.ok) return { ok: false, errors: auditPreflight.errors }

  const oldRead = readJsonFile(policyPreflight.path, 'allowlist', { preserveRaw: true })
  if (!oldRead.ok) return { ok: false, errors: oldRead.errors }
  const oldPolicyBytes = Buffer.from(oldRead.raw, 'utf8')

  const manifestValidation = validateRebaselineManifest({ manifestPath, expectedLearnerId })
  if (!manifestValidation.ok) return { ok: false, errors: manifestValidation.errors }

  const rebind = validateRebind({ oldPolicy: oldRead.value, manifestValidation, expectedLearnerId })
  if (!rebind.ok) return { ok: false, errors: rebind.errors }

  const newPolicyBytes = canonicalBytes(rebind.newPolicy)
  const auditRecord = buildAuditRecord({
    reason, manifestValidation, oldPolicyRawBytes: oldPolicyBytes, newPolicyBytes,
    policyPath: policyPreflight.path, manifestPath,
  })
  // Persist a pending attempt before replacement. A pending record is never
  // proof of publication: after a crash, inspect the recorded policy hashes.
  // Only a durable policy replacement permits a published audit outcome.
  const auditResult = writeAudit({ auditPath: auditPreflight.path, bytes: canonicalBytes(auditRecord) })
  if (!auditResult.ok) return { ok: false, errors: auditResult.errors }

  const published = atomicWritePolicy({ policyPath: policyPreflight.path, bytes: newPolicyBytes, mode: policyPreflight.mode })
  if (!published.ok) return {
    ok: false, errors: published.errors, auditPath: auditResult.path,
    policyPublished: published.replaced === true,
  }
  const completedAudit = { ...auditRecord, status: 'published' }
  const finalized = atomicWritePolicy({
    policyPath: auditResult.path, bytes: canonicalBytes(completedAudit), mode: 0o600,
  })
  // A final audit failure cannot undo an already published policy. Report that
  // explicitly so operators inspect hashes instead of retrying blindly.
  if (!finalized.ok) return {
    ok: false, errors: finalized.errors.map((error) => `audit-finalize:${error}`),
    auditPath: auditResult.path, policyPublished: true,
  }
  return {
    ok: true,
    reason,
    auditPath: auditResult.path,
    tempPath: published.tempPath,
    oldBaselineManifestSha256: oldRead.value.baselineManifestSha256,
    newBaselineManifestSha256: manifestValidation.manifestSha256,
    newPolicySha256: policySha256(newPolicyBytes),
    entryCount: rebind.newPolicy.entries.length,
    inheritedExplanationCount: rebind.newPolicy.inheritedBaselineExplanations.length,
  }
}

async function main(argv = process.argv.slice(2)) {
  const parsed = parseArgs(argv)
  if (!parsed.ok) {
    process.stdout.write(JSON.stringify({ status: 'refused', reason: parsed.reason, exitCode: 1 }) + '\n')
    process.exitCode = 1
    return { ok: false, errors: [parsed.reason] }
  }
  const result = rebaseline(parsed.value)
  const summary = {
    status: result.ok ? 'pass' : (result.policyPublished ? 'publication-uncertain' : 'refused'),
    reason: result.ok ? 'rebind-published' : (result.errors || []).join(','),
    exitCode: result.ok ? 0 : 1,
    entryCount: result.entryCount == null ? null : result.entryCount,
  }
  process.stdout.write(JSON.stringify(summary) + '\n')
  process.exitCode = result.ok ? 0 : 1
  return result
}

module.exports = {
  REQUIRED_OPTIONS,
  parseArgs,
  validateReason,
  readJsonFile,
  canonicalBytes,
  policySha256,
  validateRebaselineManifest,
  validateRebind,
  buildAuditRecord,
  preflightPolicyPath,
  preflightAuditPath,
  atomicWritePolicy,
  writeAudit,
  rebaseline,
  main,
}

if (require.main === module) {
  main().catch((err) => {
    const reason = err && typeof err.code === 'string' ? err.code : 'unhandled-error'
    process.stdout.write(JSON.stringify({ status: 'refused', reason, exitCode: 1 }) + '\n')
    process.exitCode = 1
  })
}
