'use strict'

// CHI-9 stage 5 post-deploy gate. Staging-only visual checks plus bounded QA registration.
// Compares a fresh visual-baseline capture against the accepted baseline and
// collects axe audits for the SAME live pages via the shared observer hook.
// No baseline writes or broad progress/playback actions; synthetic consent is explicitly bounded.

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const baseline = require('./visual-baseline.cjs')
const { audit, AXE_VERSION, resolveAxeSource } = require('./chi9-admin-accessibility.cjs')
const { summarizeResults, isFailure } = require('./qa-results.cjs')
const sanitizer = require('./log-sanitizer.cjs')
const httpRegistration = require('./google-registration-http.cjs')
const enrollment = require('./enrollment-e2e.cjs')
const {createRunnerSession} = require('./runner-session.cjs')

const STAGING_ORIGIN = 'https://course-hub-private-preview.onrender.com'
const POINTER_SCHEMA = 1
const ALLOWLIST_SCHEMA = 1
const KNOWN_DEBT_SCHEMA = 1
const EXPECTED_CAPTURE_COUNT = 48
const EXPECTED_LEARNER_ID = 6
const EXIT_PASS = 0
const EXIT_EXECUTION = 1
const EXIT_REGRESSION = 2

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}
function sha256File(filePath) {
  return sha256Buffer(fs.readFileSync(filePath))
}
function isSha256Hex(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
}
function isFullSha(value) {
  return typeof value === 'string' && /^[0-9a-f]{40}$/.test(value)
}
function cellKey(pageKey, width, theme) {
  return `${String(pageKey)}-${Number(width)}-${String(theme)}`
}
function captureCellKey(capture) {
  return cellKey(capture && capture.pageKey, capture && capture.width, capture && capture.requestedTheme)
}
function safeJsonRead(filePath, label) {
  let raw
  try { raw = fs.readFileSync(filePath, 'utf8') } catch (err) {
    return { ok: false, reason: `${label}-unreadable`, detail: err && err.code ? String(err.code) : 'read-error' }
  }
  try { return { ok: true, value: JSON.parse(raw), raw } } catch {
    return { ok: false, reason: `${label}-invalid-json` }
  }
}
function isSafeRelativePath(value) {
  if (typeof value !== 'string' || !value || value.startsWith('/') || value.includes('\\')) return false
  const parts = value.split('/')
  if (parts.some((p) => !p || p === '.' || p === '..')) return false
  return true
}
function containedPath(root, rel) {
  if (!isSafeRelativePath(rel)) return null
  const resolvedRoot = path.resolve(root)
  const resolved = path.resolve(resolvedRoot, rel)
  if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) return null
  return resolved
}
function sortStrings(list) {
  return [...list].map(String).sort()
}
function sameStringSet(a, b) {
  const aa = sortStrings(a)
  const bb = sortStrings(b)
  return aa.length === bb.length && aa.every((v, i) => v === bb[i])
}
function uniq(values) {
  return [...new Set(values)]
}

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith('--')) continue
    const key = arg.slice(2)
    const next = argv[i + 1]
    if (next == null || next.startsWith('--')) { out[key] = true; continue }
    out[key] = next
    i++
  }
  return out
}

function checkLiveOrigin({ target, baseUrl }) {
  if (target !== 'staging') return { ok: false, reason: 'target-must-be-staging' }
  let u
  try { u = new URL(String(baseUrl || '')) } catch { return { ok: false, reason: 'base-url-invalid' } }
  if (u.origin !== STAGING_ORIGIN || u.username || u.password || u.pathname !== '/' || u.search || u.hash) {
    return { ok: false, reason: 'base-url-origin-not-allowed' }
  }
  return { ok: true, origin: u.origin }
}

function expectedCellKeys() {
  return baseline.buildMatrix().map((entry) => cellKey(entry.pageKey, entry.width, entry.theme))
}

function validatePointer(pointer, { expectedManifestSha256 } = {}) {
  const errors = []
  if (!pointer || typeof pointer !== 'object' || Array.isArray(pointer)) return { ok: false, errors: ['pointer-not-object'] }
  if (pointer.schemaVersion !== POINTER_SCHEMA) errors.push('pointer-schema-version')
  if (pointer.status !== 'ACCEPTED') errors.push('pointer-status-not-accepted')
  if (!isSafeRelativePath(pointer.baselineDirectory)) errors.push('pointer-baseline-directory-unsafe')
  if (!isSafeRelativePath(pointer.manifest)) errors.push('pointer-manifest-path-unsafe')
  if (!isSha256Hex(pointer.manifestSha256)) errors.push('pointer-manifest-sha256-invalid')
  if (!isFullSha(pointer.stagingCommitSha)) errors.push('pointer-staging-commit-invalid')
  if (pointer.captureCount !== EXPECTED_CAPTURE_COUNT) errors.push('pointer-capture-count')
  if (typeof pointer.baselineDirectory === 'string' && typeof pointer.manifest === 'string') {
    const prefix = pointer.baselineDirectory.replace(/\/+$/, '') + '/'
    if (!pointer.manifest.startsWith(prefix)) errors.push('pointer-manifest-not-contained')
  }
  if (expectedManifestSha256 && isSha256Hex(pointer.manifestSha256) && pointer.manifestSha256 !== expectedManifestSha256) {
    errors.push('pointer-manifest-sha256-mismatch')
  }
  return { ok: errors.length === 0, errors }
}

function validateManifestShape(manifest, { sourceLabel, acceptedGaps = new Map() } = {}) {
  const errors = []
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return { ok: false, errors: [`${sourceLabel}-not-object`] }
  if (manifest.schemaVersion !== 1) errors.push(`${sourceLabel}-schema-version`)
  if (manifest.captureCount !== undefined && manifest.captureCount !== EXPECTED_CAPTURE_COUNT) errors.push(`${sourceLabel}-capture-count`)
  if (!Array.isArray(manifest.captures)) errors.push(`${sourceLabel}-captures-not-array`)
  if (Array.isArray(manifest.captures) && manifest.captures.length !== EXPECTED_CAPTURE_COUNT) errors.push(`${sourceLabel}-captures-length`)
  if (manifest.gaps !== undefined && !Array.isArray(manifest.gaps)) errors.push(`${sourceLabel}-gaps-invalid`)
  for (const gap of Array.isArray(manifest.gaps) ? manifest.gaps : []) {
    const key = cellKey(gap?.pageKey, gap?.width, gap?.theme)
    if (!gap || gap.fails !== false || gap.na !== false || acceptedGaps.get(key) !== gap.reason) {
      errors.push(`${sourceLabel}-gap-unapproved:${key}`)
    }
  }
  const keys = []
  const seen = new Set()
  const dupes = new Set()
  if (Array.isArray(manifest.captures)) {
    for (const capture of manifest.captures) {
      if (!capture || typeof capture !== 'object') { errors.push(`${sourceLabel}-capture-not-object`); continue }
      const key = captureCellKey(capture)
      keys.push(key)
      if (seen.has(key)) dupes.add(key)
      seen.add(key)
      if (!isSha256Hex(capture?.png?.sha256)) errors.push(`${sourceLabel}-png-sha256-missing:${key}`)
      if (typeof capture.screenshot !== 'string' || !capture.screenshot) errors.push(`${sourceLabel}-screenshot-missing:${key}`)
      if (capture.ok !== true) errors.push(`${sourceLabel}-capture-not-ok:${key}`)
      if (Array.isArray(capture.reasons) && capture.reasons.length !== 0) errors.push(`${sourceLabel}-capture-reasons:${key}`)
      if (capture.gap && acceptedGaps.get(key) !== capture.gap) errors.push(`${sourceLabel}-capture-gap:${key}`)
    }
  }
  if (dupes.size) errors.push(`${sourceLabel}-duplicate-cells:${sortStrings([...dupes]).join(',')}`)
  const expected = expectedCellKeys()
  if (!sameStringSet(keys, expected)) {
    const missing = expected.filter((k) => !seen.has(k))
    const unknown = keys.filter((k) => !expected.includes(k))
    if (missing.length) errors.push(`${sourceLabel}-missing-cells:${missing.join(',')}`)
    if (unknown.length) errors.push(`${sourceLabel}-unknown-cells:${uniq(unknown).join(',')}`)
  }
  return { ok: errors.length === 0, errors, keys }
}

// This map is trusted only after the pointer SHA has authenticated the manifest.
// A documented alternate route is a successful capture, not a missing page.
function acceptedGapMap(manifest) {
  const result = new Map()
  for (const gap of Array.isArray(manifest?.gaps) ? manifest.gaps : []) {
    const key = cellKey(gap?.pageKey, gap?.width, gap?.theme)
    const capture = manifest.captures?.find(c => captureCellKey(c) === key)
    if (gap?.fails === false && gap.na === false && typeof gap.reason === 'string' && gap.reason && capture?.ok === true && capture.gap === gap.reason) result.set(key, gap.reason)
  }
  return result
}

function validateBaselineIntegrity({ baselineDir, manifest, manifestRawSha256, expectedManifestSha256 }) {
  const errors = []
  if (!isSha256Hex(manifestRawSha256)) errors.push('baseline-manifest-sha256-unavailable')
  if (isSha256Hex(expectedManifestSha256) && manifestRawSha256 !== expectedManifestSha256) {
    errors.push('baseline-manifest-sha256-mismatch')
  }
  const shape = validateManifestShape(manifest, { sourceLabel: 'baseline', acceptedGaps: acceptedGapMap(manifest) })
  errors.push(...shape.errors)
  const files = new Map()
  if (Array.isArray(manifest && manifest.captures)) {
    for (const capture of manifest.captures) {
      const key = captureCellKey(capture)
      const shot = capture && capture.screenshot
      if (typeof shot !== 'string') continue
      const abs = containedPath(baselineDir, shot)
      if (!abs) { errors.push(`baseline-screenshot-path-unsafe:${key}`); continue }
      let buf
      try { buf = fs.readFileSync(abs) } catch {
        errors.push(`baseline-screenshot-missing:${key}`)
        continue
      }
      const actual = sha256Buffer(buf)
      if (actual !== capture.png?.sha256) errors.push(`baseline-screenshot-sha256-mismatch:${key}`)
      const decoded = baseline.inspectPng(buf)
      if (!decoded.ok) errors.push(`baseline-screenshot-png-invalid:${key}`)
      files.set(key, { path: abs, sha256: actual, buffer: buf, decoded })
    }
  }
  return { ok: errors.length === 0, errors, files }
}

function validateAllowlist(allowlist, { expectedManifestSha256, baselineFiles, manifestIdentity } = {}) {
  const errors = []
  if (!allowlist || typeof allowlist !== 'object' || Array.isArray(allowlist)) return { ok: false, errors: ['allowlist-not-object'], entries: [] }
  // captureIdentity is an optional additive binding. A legacy policy without it
  // stays readable; a new binding is only accepted when it matches the identity
  // recorded in the hash-authenticated baseline manifest. Pair matching below is
  // unchanged and is never weakened by the binding.
  const allowedKeys = new Set(['schemaVersion', 'baselineManifestSha256', 'captureIdentity', 'inheritedBaselineExplanations', 'entries'])
  for (const key of Object.keys(allowlist)) if (!allowedKeys.has(key)) errors.push(`allowlist-unknown-key:${key}`)
  if (allowlist.schemaVersion !== ALLOWLIST_SCHEMA) errors.push('allowlist-schema-version')
  if (!isSha256Hex(allowlist.baselineManifestSha256)) errors.push('allowlist-baseline-manifest-sha256-invalid')
  else if (expectedManifestSha256 && allowlist.baselineManifestSha256 !== expectedManifestSha256) {
    errors.push('allowlist-baseline-manifest-sha256-mismatch')
  }
  let identityBound = false
  if (Object.prototype.hasOwnProperty.call(allowlist, 'captureIdentity')) {
    const binding = baseline.validateCaptureIdentity(allowlist.captureIdentity, { expectedLearnerId: EXPECTED_LEARNER_ID })
    if (!binding.ok) errors.push(...binding.errors.map((error) => `allowlist-capture-identity:${error}`))
    else if (binding.value.identityVerified !== true) {
      errors.push('allowlist-capture-identity-unverified')
    } else if (!manifestIdentity || manifestIdentity.invalid === true) {
      errors.push('allowlist-capture-identity-no-manifest-binding')
    } else if (!binding.value || manifestIdentity.expectedLearnerId !== binding.value.expectedLearnerId
      || manifestIdentity.learnerClass !== binding.value.learnerClass
      || manifestIdentity.identityVerified !== binding.value.identityVerified) {
      errors.push('allowlist-capture-identity-mismatch')
    } else identityBound = true
  }
  const inherited = allowlist.inheritedBaselineExplanations
  if (!Array.isArray(inherited)) errors.push('allowlist-inherited-not-array')
  else {
    const seen = new Set()
    for (const item of inherited) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) { errors.push('allowlist-inherited-entry-invalid'); continue }
      const allowed = new Set(['cell', 'reason', 'evidenceRef'])
      for (const k of Object.keys(item)) if (!allowed.has(k)) errors.push('allowlist-inherited-unknown-key')
      if (typeof item.cell !== 'string' || !item.cell) errors.push('allowlist-inherited-cell-invalid')
      if (typeof item.reason !== 'string' || !item.reason.trim()) errors.push('allowlist-inherited-reason-invalid')
      if (typeof item.evidenceRef !== 'string' || !item.evidenceRef.trim()) errors.push('allowlist-inherited-evidence-invalid')
      const cell = String(item.cell || '')
      if (seen.has(cell)) errors.push(`allowlist-inherited-duplicate:${cell}`)
      seen.add(cell)
      if (cell && !expectedCellKeys().includes(cell)) errors.push(`allowlist-inherited-unknown-cell:${cell}`)
    }
  }

  const entries = allowlist.entries
  const normalized = []
  if (!Array.isArray(entries)) errors.push('allowlist-entries-not-array')
  else {
    const seen = new Set()
    for (const item of entries) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) { errors.push('allowlist-entry-invalid'); continue }
      const allowed = new Set(['cell', 'reason', 'evidenceRef', 'baselinePngSha256', 'candidatePngSha256'])
      for (const k of Object.keys(item)) if (!allowed.has(k)) errors.push(`allowlist-entry-unknown-key:${String(k)}`)
      const cell = typeof item.cell === 'string' ? item.cell : ''
      const reason = typeof item.reason === 'string' ? item.reason.trim() : ''
      const evidenceRef = typeof item.evidenceRef === 'string' ? item.evidenceRef.trim() : ''
      const baseSha = item.baselinePngSha256
      const candSha = item.candidatePngSha256
      if (!expectedCellKeys().includes(cell)) errors.push(`allowlist-entry-unknown-cell:${cell}`)
      if (!reason) errors.push(`allowlist-entry-reason-missing:${cell}`)
      if (!evidenceRef) errors.push(`allowlist-entry-evidence-missing:${cell}`)
      if (!isSha256Hex(baseSha)) errors.push(`allowlist-entry-baseline-sha-invalid:${cell}`)
      if (!isSha256Hex(candSha)) errors.push(`allowlist-entry-candidate-sha-invalid:${cell}`)
      const pairKey = `${cell}\0${baseSha}\0${candSha}`
      if (seen.has(cell)) errors.push(`allowlist-entry-duplicate-cell:${cell}`)
      if (seen.has(pairKey)) errors.push(`allowlist-entry-duplicate-pair:${cell}`)
      seen.add(cell)
      seen.add(pairKey)
      const baselineFile = baselineFiles && baselineFiles.get(cell)
      // An explicitly rebound manifest may incorporate the exact approved
      // candidate image. Retain the historical pair unchanged; runtime matching
      // remains directional, so it cannot excuse reverse or future differences.
      const incorporated = identityBound && isSha256Hex(candSha) && baselineFile && baselineFile.sha256 === candSha
      if (baselineFile && isSha256Hex(baseSha) && baselineFile.sha256 !== baseSha && !incorporated) {
        errors.push(`allowlist-baseline-sha-does-not-match-baseline:${cell}`)
      }
      normalized.push({ cell, reason, evidenceRef, baselinePngSha256: baseSha, candidatePngSha256: candSha })
    }
  }
  return { ok: errors.length === 0, errors, entries: normalized }
}

function isStringArray(value) {
  return Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'string' && v.length > 0)
}
function targetEquals(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
  return a.every((v, i) => v === b[i])
}

function validateKnownDebt(policy) {
  const errors = []
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)) return { ok: false, errors: ['known-debt-not-object'], entries: [] }
  const allowedKeys = new Set(['schemaVersion', 'entries'])
  for (const key of Object.keys(policy)) if (!allowedKeys.has(key)) errors.push(`known-debt-unknown-key:${key}`)
  if (policy.schemaVersion !== KNOWN_DEBT_SCHEMA) errors.push('known-debt-schema-version')
  if (!Array.isArray(policy.entries)) return { ok: false, errors: [...errors, 'known-debt-entries-not-array'], entries: [] }
  const allowedEntryKeys = new Set(['page', 'rule', 'impact', 'target', 'reason', 'evidenceRef'])
  const seen = new Set()
  const entries = []
  for (const item of policy.entries) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) { errors.push('known-debt-entry-invalid'); continue }
    for (const k of Object.keys(item)) if (!allowedEntryKeys.has(k)) errors.push(`known-debt-entry-unknown-key:${String(k)}`)
    const page = typeof item.page === 'string' ? item.page : ''
    const rule = typeof item.rule === 'string' ? item.rule : ''
    const impact = typeof item.impact === 'string' ? item.impact : ''
    const reason = typeof item.reason === 'string' ? item.reason.trim() : ''
    const evidenceRef = typeof item.evidenceRef === 'string' ? item.evidenceRef.trim() : ''
    const target = item.target
    if (!expectedCellKeys().some((k) => k.startsWith(page + '-'))) errors.push(`known-debt-page-unknown:${page}`)
    if (!rule) errors.push('known-debt-rule-missing')
    if (!['critical', 'serious', 'moderate', 'minor'].includes(impact)) errors.push(`known-debt-impact-invalid:${impact}`)
    if (!isStringArray(target)) errors.push(`known-debt-target-invalid:${page}:${rule}`)
    if (!reason) errors.push(`known-debt-reason-missing:${page}:${rule}`)
    if (!evidenceRef) errors.push(`known-debt-evidence-missing:${page}:${rule}`)
    const key = JSON.stringify({ page, rule, impact, target })
    if (seen.has(key)) errors.push(`known-debt-duplicate:${page}:${rule}`)
    seen.add(key)
    entries.push({ page, rule, impact, target: Array.isArray(target) ? [...target] : target, reason, evidenceRef })
  }
  // The plan states "Only these two entries..." Fail closed on unknown extras.
  const allowedExact = [
    { page: 'admin-dashboard', rule: 'label', impact: 'critical', target: ['#react-select-_r_1_-input'] },
    { page: 'admin-dashboard', rule: 'aria-hidden-focus', impact: 'serious', target: ['.dropdown-indicator'] },
  ]
  if (entries.length !== allowedExact.length) errors.push('known-debt-entry-count')
  for (const expected of allowedExact) {
    const found = entries.some((e) => e.page === expected.page && e.rule === expected.rule && e.impact === expected.impact && targetEquals(e.target, expected.target))
    if (!found) errors.push(`known-debt-missing-expected:${expected.page}:${expected.rule}`)
  }
  for (const entry of entries) {
    const allowed = allowedExact.some((e) => e.page === entry.page && e.rule === entry.rule && e.impact === entry.impact && targetEquals(e.target, entry.target))
    if (!allowed) errors.push(`known-debt-unrecognized-entry:${entry.page}:${entry.rule}`)
  }
  return { ok: errors.length === 0, errors, entries }
}

function comparePngBuffers(baselineBuf, candidateBuf) {
  const baseSha = sha256Buffer(baselineBuf)
  const candSha = sha256Buffer(candidateBuf)
  if (baseSha === candSha) {
    const valid = baseline.inspectPng(baselineBuf)
    if (!valid.ok) return { ok: false, reason: 'baseline-png-decode:invalid-png', baselineSha256: baseSha, candidateSha256: candSha }
    return { ok: true, identicalBytes: true, identicalPixels: true, baselineSha256: baseSha, candidateSha256: candSha }
  }
  const base = baseline.decodePngRgba(baselineBuf)
  const cand = baseline.decodePngRgba(candidateBuf)
  if (!base.ok) return { ok: false, reason: `baseline-png-decode:${base.reason || 'unknown'}`, baselineSha256: baseSha, candidateSha256: candSha }
  if (!cand.ok) return { ok: false, reason: `candidate-png-decode:${cand.reason || 'unknown'}`, baselineSha256: baseSha, candidateSha256: candSha }
  if (base.width !== cand.width || base.height !== cand.height) {
    return { ok: false, reason: 'dimension-mismatch', identicalPixels: false, baselineSha256: baseSha, candidateSha256: candSha, baselineWidth: base.width, baselineHeight: base.height, candidateWidth: cand.width, candidateHeight: cand.height }
  }
  const identicalPixels = base.rgba.length === cand.rgba.length && base.rgba.equals(cand.rgba)
  return { ok: identicalPixels, identicalBytes: false, identicalPixels, baselineSha256: baseSha, candidateSha256: candSha, width: base.width, height: base.height }
}

function evaluateVisualDiff({ cell, baselineBuf, candidateBuf, allowlistEntries }) {
  const cmp = comparePngBuffers(baselineBuf, candidateBuf)
  if (cmp.identicalPixels) {
    return { cell, status: 'pass', ...cmp }
  }
  if (cmp.reason && (cmp.reason.startsWith('baseline-png-decode') || cmp.reason.startsWith('candidate-png-decode') || cmp.reason === 'dimension-mismatch')) {
    return { cell, status: 'fail', reason: cmp.reason, ...cmp }
  }
  // Pixels differ: allow only exact reviewed pair.
  const match = (allowlistEntries || []).find((e) => e.cell === cell && e.baselinePngSha256 === cmp.baselineSha256 && e.candidatePngSha256 === cmp.candidateSha256)
  if (match) {
    return { cell, status: 'pass', allowed: true, reason: 'allowlisted-exact-pair', evidenceRef: match.evidenceRef, ...cmp }
  }
  return { cell, status: 'fail', reason: 'visual-diff-unexplained', ...cmp }
}

function normalizeAxeNode(node) {
  if (!node || typeof node !== 'object') return null
  const target = Array.isArray(node.target) ? node.target.map(String) : node.target
  return { target, impact: typeof node.impact === 'string' ? node.impact : null }
}
function normalizeAxeRule(rule) {
  if (!rule || typeof rule !== 'object') return null
  return {
    id: typeof rule.id === 'string' ? rule.id : null,
    impact: typeof rule.impact === 'string' ? rule.impact : null,
    nodes: Array.isArray(rule.nodes) ? rule.nodes.map(normalizeAxeNode) : null,
  }
}
function normalizeAxeSection(section) {
  if (!section || typeof section !== 'object') return null
  return {
    violations: Array.isArray(section.violations) ? section.violations.map(normalizeAxeRule) : null,
    incomplete: Array.isArray(section.incomplete) ? section.incomplete.map(normalizeAxeRule) : null,
  }
}
function validateAxeResultShape(result) {
  const errors = []
  if (!result || typeof result !== 'object') return ['axe-result-not-object']
  if (result.axeVersion !== AXE_VERSION) errors.push('axe-version-mismatch')
  const wcag = normalizeAxeSection(result.wcag)
  const best = normalizeAxeSection(result.bestPractice)
  for (const [name, section] of [['wcag', wcag], ['bestPractice', best]]) {
    if (!section) { errors.push(`axe-${name}-missing`); continue }
    for (const kind of ['violations', 'incomplete']) {
      if (!Array.isArray(section[kind])) { errors.push(`axe-${name}-${kind}-not-array`); continue }
      for (const rule of section[kind]) {
        if (!rule || typeof rule.id !== 'string' || !rule.id) { errors.push(`axe-${name}-${kind}-rule-id`); continue }
        if (!['critical', 'serious', 'moderate', 'minor', ...(kind === 'incomplete' ? [null] : [])].includes(rule.impact)) errors.push(`axe-${name}-${kind}-rule-impact`)
        if (!Array.isArray(rule.nodes) || rule.nodes.length === 0) { errors.push(`axe-${name}-${kind}-nodes-empty-or-invalid`); continue }
        for (const node of rule.nodes) {
          if (!node || !isStringArray(node.target)) { errors.push(`axe-${name}-${kind}-target-invalid`); continue }
          if (!['critical', 'serious', 'moderate', 'minor', ...(kind === 'incomplete' ? [null] : [])].includes(node.impact)) errors.push(`axe-${name}-${kind}-node-impact-invalid`)
        }
      }
    }
  }
  return errors
}

function axeNodeMatchesDebt(node, entry) {
  return node && targetEquals(node.target, entry.target) && node.impact === entry.impact
}

function evaluateAxeForCell({ cell, pageKey, result, knownDebtEntries }) {
  const shapeErrors = validateAxeResultShape(result)
  if (shapeErrors.length) {
    return { cell, pageKey, status: 'fail', reason: 'axe-result-invalid', errors: shapeErrors, seriousCritical: [], reported: { wcag: [], bestPractice: [] }, incomplete: { wcag: [], bestPractice: [] } }
  }
  const seriousCritical = []
  const reported = { wcag: [], bestPractice: [] }
  const incomplete = { wcag: [], bestPractice: [] }
  for (const sectionName of ['wcag', 'bestPractice']) {
    const section = result[sectionName]
    for (const rule of section.violations) {
      reported[sectionName].push({ id: rule.id, impact: rule.impact, nodes: rule.nodes.length })
      for (const node of rule.nodes) {
        const nodeImpact = node.impact || rule.impact
        const isSeriousCritical = ['serious', 'critical'].includes(nodeImpact)
        if (!isSeriousCritical) continue
        const matches = (knownDebtEntries || []).some((entry) => entry.page === pageKey && entry.rule === rule.id && entry.impact === nodeImpact && axeNodeMatchesDebt(node, entry))
        if (!matches) {
          seriousCritical.push({ section: sectionName, rule: rule.id, impact: nodeImpact, target: node.target, kind: 'violation' })
        }
      }
    }
    for (const rule of section.incomplete) {
      incomplete[sectionName].push({ id: rule.id, impact: rule.impact, nodes: rule.nodes.map((n) => ({ impact: n.impact, target: n.target })) })

    }
  }
  const gateFail = seriousCritical.length > 0
  return {
    cell, pageKey, status: gateFail ? 'fail' : 'pass',
    reason: gateFail ? 'axe-serious-critical-violation' : null,
    seriousCritical,
    reported,
    incomplete,
  }
}

function makeRecorder() {
  const results = []
  return {
    results,
    record(entry) {
      const row = { ...entry, ok: entry.ok === true, status: entry.ok === true ? 'pass' : 'fail' }
      results.push(row)
      return row
    },
    note() {},
    redact(value) { return sanitizer.redact(String(value == null ? '' : value)) },
  }
}

async function runAxeObserver({ page, entry }) {
  const result = await audit(page)
  let selectedLesson = null
  if (entry?.pageKey?.startsWith('signed-in-video-')) {
    try { selectedLesson = await require('./selected-lesson-theme.cjs').inspectSelectedLesson(page) }
    catch { selectedLesson = {ok: false, failures: [{reason: 'selected-lesson-inspection-failed'}]} }
  }
  return { axeVersion: AXE_VERSION, ...result, ...(selectedLesson ? { selectedLesson } : {}) }
}

function loadAndValidateInputs({ pointerPath, allowlistPath, knownDebtPath, outDir }) {
  const failures = []
  const pointerRead = safeJsonRead(pointerPath, 'pointer')
  if (!pointerRead.ok) return { ok: false, reason: pointerRead.reason, failures: [pointerRead] }
  const pointer = pointerRead.value
  const pointerValidation = validatePointer(pointer)
  if (!pointerValidation.ok) return { ok: false, reason: 'pointer-invalid', failures: pointerValidation.errors.map((e) => ({ reason: e })) }

  const pointerDir = path.dirname(path.resolve(pointerPath))
  const manifestRel = pointer.manifest
  const manifestAbs = containedPath(pointerDir, manifestRel)
  if (!manifestAbs) return { ok: false, reason: 'pointer-manifest-path-unsafe', failures: [{ reason: 'pointer-manifest-path-unsafe' }] }
  const manifestRead = safeJsonRead(manifestAbs, 'baseline-manifest')
  if (!manifestRead.ok) return { ok: false, reason: manifestRead.reason, failures: [manifestRead] }
  const manifestSha256 = sha256Buffer(Buffer.from(manifestRead.raw, 'utf8'))
  const pointerShaCheck = validatePointer(pointer, { expectedManifestSha256: manifestSha256 })
  if (!pointerShaCheck.ok) return { ok: false, reason: 'pointer-manifest-sha256-mismatch', failures: pointerShaCheck.errors.map((e) => ({ reason: e })) }

  const baselineDir = path.resolve(pointerDir, pointer.baselineDirectory)
  const manifestDir = path.dirname(manifestAbs)
  // baseline dir must contain the manifest (manifest path is baselineDirectory/manifest.json per contract)
  if (path.resolve(manifestDir) !== baselineDir) {
    return { ok: false, reason: 'pointer-manifest-directory-mismatch', failures: [{ reason: 'pointer-manifest-directory-mismatch' }] }
  }

  const baselineIntegrity = validateBaselineIntegrity({ baselineDir, manifest: manifestRead.value, manifestRawSha256: manifestSha256, expectedManifestSha256: pointer.manifestSha256 })
  if (!baselineIntegrity.ok) return { ok: false, reason: 'baseline-integrity-invalid', failures: baselineIntegrity.errors.map((e) => ({ reason: e })) }

  const allowlistRead = safeJsonRead(allowlistPath, 'allowlist')
  if (!allowlistRead.ok) return { ok: false, reason: allowlistRead.reason, failures: [allowlistRead] }
  const allowlistValidation = validateAllowlist(allowlistRead.value, {
    expectedManifestSha256: manifestSha256,
    baselineFiles: baselineIntegrity.files,
    manifestIdentity: baseline.extractCaptureIdentity(manifestRead.value),
  })
  if (!allowlistValidation.ok) return { ok: false, reason: 'allowlist-invalid', failures: allowlistValidation.errors.map((e) => ({ reason: e })) }

  const debtRead = safeJsonRead(knownDebtPath, 'known-debt')
  if (!debtRead.ok) return { ok: false, reason: debtRead.reason, failures: [debtRead] }
  const debtValidation = validateKnownDebt(debtRead.value)
  if (!debtValidation.ok) return { ok: false, reason: 'known-debt-invalid', failures: debtValidation.errors.map((e) => ({ reason: e })) }

  return {
    ok: true,
    pointer,
    manifest: manifestRead.value,
    manifestSha256,
    baselineDir,
    baselineFiles: baselineIntegrity.files,
    allowlist: allowlistValidation,
    knownDebt: debtValidation,
    acceptedGaps: acceptedGapMap(manifestRead.value),
  }
}

function validateCandidateManifest(manifest, sourceLabel = 'candidate', acceptedGaps = new Map()) {
  return validateManifestShape(manifest, { sourceLabel, acceptedGaps })
}

function evaluateCandidate({ candidateDir, candidateManifest, baselineFiles, allowlistEntries, knownDebtEntries, acceptedGaps = new Map() }) {
  const errors = []
  const shape = validateCandidateManifest(candidateManifest, 'candidate', acceptedGaps)
  errors.push(...shape.errors)

  const captures = Array.isArray(candidateManifest && candidateManifest.captures) ? candidateManifest.captures : []
  const byKey = new Map()
  for (const capture of captures) {
    const key = captureCellKey(capture)
    if (byKey.has(key)) errors.push(`candidate-duplicate-cell:${key}`)
    byKey.set(key, capture)
  }

  const visualResults = []
  const axeResults = []
  const expected = expectedCellKeys()
  for (const key of expected) {
    const capture = byKey.get(key)
    if (!capture) {
      visualResults.push({ cell: key, status: 'fail', reason: 'candidate-missing-cell' })
      axeResults.push({ cell: key, pageKey: key.replace(/-\d+-(light|dark)$/, ''), status: 'fail', reason: 'candidate-missing-cell' })
      continue
    }
    // Candidate integrity
    if (capture.ok !== true || (Array.isArray(capture.reasons) && capture.reasons.length) || (capture.gap && acceptedGaps.get(key) !== capture.gap)) {
      visualResults.push({ cell: key, status: 'fail', reason: 'candidate-capture-not-ok' })
    } else {
      const shot = capture.screenshot
      const abs = containedPath(candidateDir, typeof shot === 'string' ? shot : '')
      if (!abs) {
        visualResults.push({ cell: key, status: 'fail', reason: 'candidate-screenshot-path-unsafe' })
      } else {
        let buf
        try { buf = fs.readFileSync(abs) } catch {
          visualResults.push({ cell: key, status: 'fail', reason: 'candidate-screenshot-missing' })
          buf = null
        }
        if (buf) {
          const actualSha = sha256Buffer(buf)
          const expectedSha = capture && capture.png && capture.png.sha256
          if (!isSha256Hex(expectedSha) || actualSha !== expectedSha) {
            visualResults.push({ cell: key, status: 'fail', reason: 'candidate-screenshot-sha256-mismatch', baselineSha256: null, candidateSha256: actualSha })
          } else {
            const baseFile = baselineFiles.get(key)
            if (!baseFile) {
              visualResults.push({ cell: key, status: 'fail', reason: 'baseline-missing-cell' })
            } else {
              visualResults.push(evaluateVisualDiff({ cell: key, baselineBuf: baseFile.buffer, candidateBuf: buf, allowlistEntries }))
            }
          }
        }
      }
    }

    if (capture.observed?.selectedLesson?.ok === false) errors.push(`candidate-selected-lesson-contrast:${key}`)

    // Axe result is attached by the observer as capture.observed
    const pageKey = capture.pageKey
    if (!capture.observed || typeof capture.observed !== 'object') {
      axeResults.push({ cell: key, pageKey, status: 'fail', reason: 'axe-result-missing' })
    } else {
      axeResults.push(evaluateAxeForCell({ cell: key, pageKey, result: capture.observed, knownDebtEntries }))
    }
  }

  // Reject unknown/extra candidate cells
  for (const key of byKey.keys()) {
    if (!expected.includes(key)) errors.push(`candidate-unknown-cell:${key}`)
  }

  const visualFailed = visualResults.filter((r) => r.status !== 'pass')
  const axeFailed = axeResults.filter((r) => r.status !== 'pass')
  const incompleteRuleObservations = []
  for (const r of axeResults) {
    for (const section of ['wcag', 'bestPractice']) {
      for (const rule of (r.incomplete && r.incomplete[section]) || []) {
        incompleteRuleObservations.push({ cell: r.cell, section, rule: rule.id, impact: rule.impact, nodes: (rule.nodes || []).length })
      }
    }
  }

  return {
    ok: errors.length === 0 && visualFailed.length === 0 && axeFailed.length === 0,
    errors,
    visualResults,
    axeResults,
    summary: {
      cells: expected.length,
      visualPass: visualResults.filter((r) => r.status === 'pass').length,
      visualFail: visualFailed.length,
      axePass: axeResults.filter((r) => r.status === 'pass').length,
      axeFail: axeFailed.length,
      incompleteCount: incompleteRuleObservations.length,
      incompleteRuleObservations: incompleteRuleObservations.length,
    },
    incompleteRuleObservations,
    incompleteNodes: incompleteRuleObservations,
  }
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n')
}

function resultRecord(ok, name, detail, extra = {}) {
  return { ok, name, detail: String(detail || ''), ...extra }
}

function formatGateSummaryLines({ status, reason, visualPass, visualFail, cells, axePass, axeFail, incompleteRuleObservations, captureRecords, captureFailures }) {
  return [
    `CHI-9 gate: ${String(status).toUpperCase()}`,
    `reason: ${reason}`,
    `visual: ${visualPass}/${cells} pass, ${visualFail} fail`,
    `axe: ${axePass}/${cells} pass, ${axeFail} fail, ${incompleteRuleObservations} incomplete rule observations`,
    `captures: ${captureRecords} records, ${captureFailures} failures`,
  ]
}

function googleQaPrerequisites(env) {
  return httpRegistration.prerequisites(env)
}

// Registration and DB state only, over the shared existing-HTTP lifecycle. No
// browser, capture file, course id or Render one-off is involved.
async function runGoogleRegistrationCheck({ env = process.env, transport = httpRegistration.createTransport(), lifecycle = httpRegistration.runRegistrationHttp } = {}) {
  const origin = checkLiveOrigin({ target: 'staging', baseUrl: env.BASE_URL || STAGING_ORIGIN })
  if (!origin.ok) return { ok: false, reason: 'google-origin-not-staging' }
  const missing = googleQaPrerequisites(env)
  if (missing.length) return { ok: false, reason: 'google-qa-prerequisites-missing', missing }
  try {
    const result = await lifecycle({ env, origin: origin.origin, runID: env.QA_GOOGLE_RUN_ID, transport })
    if (!result || result.ok !== true) return { ok: false, reason: (result && result.reason) || 'google-registration-failed' }
    return {
      ok: true, reason: null, entries: result.entries, counts: result.counts,
      identities: result.identities, repeat: result.repeat, deny: result.deny,
    }
  } catch {
    return { ok: false, reason: 'google-registration-exception' }
  }
}

// Mandatory: no opt-out, missing/malformed evidence is a regression.
async function runEnrollmentCheck({env = process.env, browser, outDir, transport, runnerSession, lifecycle = enrollment.runEnrollmentE2E} = {}) {
  const {sanitizeDiagnostic} = require('./enrollment-diagnostics.cjs')
  const failure = diagnostic => ({ok: false, reason: 'enrollment-e2e-failed', diagnostic: sanitizeDiagnostic(diagnostic)})
  const origin = env.BASE_URL || STAGING_ORIGIN
  if (enrollment.prerequisites(env).length || !checkLiveOrigin({target: 'staging', baseUrl: origin}).ok) {
    return {ok: false, reason: 'enrollment-prerequisites-missing',
      diagnostic: sanitizeDiagnostic({step: 'prerequisites', reason: 'enrollment-prerequisites-missing'})}
  }
  try {
    const result = await lifecycle({env, origin, target: 'staging', browser, outDir, transport, runnerSession})
    if (result?.ok === true && result.counts?.enrollments === 1 && result.counts?.repeatEnrollments === 1
      && result.counts?.completedLessons === 2 && result.counts?.screenshots === 16) {
      return {ok: true, counts: {enrollments: 1, repeatEnrollments: 1, completedLessons: 2, screenshots: 16}}
    }
    if (result?.ok === false) return failure({step: result.step, reason: result.reason})
    return failure({step: 'enrollment-lifecycle', reason: 'enrollment-result-invalid'})
  } catch {
    return failure({step: 'enrollment-lifecycle', reason: 'enrollment-lifecycle-exception'})
  }
}

function recordEnrollmentCheck(report, result) {
  report.enrollment = result
  report.checks.push(resultRecord(result.ok === true, 'enrollment-e2e', result.ok === true ? 'ok' : 'failed'))
  return result.ok === true ? EXIT_PASS : EXIT_REGRESSION
}

async function runGate(opts) {
  const started = new Date().toISOString()
  const args = opts || {}
  const target = String(args.target || process.env.TARGET || '')
  const baseUrl = String(args.baseUrl || args['base-url'] || process.env.BASE_URL || '')
  const outDir = path.resolve(String(args.outDir || args['out-dir'] || process.env.OUT_DIR || path.join(process.cwd(), 'runs', 'chi9-gate-local')))
  const pointerPath = path.resolve(String(args.baselinePointer || args['baseline-pointer'] || process.env.BASELINE_POINTER || '/srv/ops/qa/baselines/chi-9/current.json'))
  const allowlistPath = path.resolve(String(args.allowlist || process.env.ALLOWLIST_PATH || path.join(__dirname, 'chi9-visual-allowlist.json')))
  const knownDebtPath = path.resolve(String(args.knownDebt || args['known-debt'] || process.env.KNOWN_DEBT_PATH || path.join(__dirname, 'chi9-axe-known-debt.json')))

  let runnerSession
  const report = {
    session: {gateLoginAttempts: 0, adminLoginAttempts: 0, readiness: {status: 'not-started', elapsedMs: 0, samples: []}},
    schemaVersion: 1,
    gate: 'chi9-post-deploy-gate',
    startedAt: started,
    finishedAt: null,
    target,
    baseUrlOrigin: null,
    status: 'fail',
    exitCode: EXIT_EXECUTION,
    reason: null,
    pointerPath,
    allowlistPath,
    knownDebtPath,
    outDir,
    checks: [],
    visual: null,
    axe: null,
    summary: null,
  }

  const fail = (exitCode, reason, extra = {}) => {
    report.status = exitCode === EXIT_PASS ? 'pass' : 'fail'
    report.exitCode = exitCode
    report.reason = reason
    Object.assign(report, extra)
    report.finishedAt = new Date().toISOString()
    if (runnerSession?.metrics) report.session = runnerSession.metrics()
    return report
  }

  // 1) Live origin/target gate before any secret read or browser side effect.
  const originCheck = checkLiveOrigin({ target, baseUrl })
  if (!originCheck.ok) {
    report.checks.push(resultRecord(false, 'origin', originCheck.reason))
    return fail(EXIT_REGRESSION, originCheck.reason)
  }
  report.baseUrlOrigin = originCheck.origin
  report.checks.push(resultRecord(true, 'origin', originCheck.origin))

  // 2) Require STAGING_COMMIT_SHA (full 40) supplied externally.
  const commitSha = String(process.env.STAGING_COMMIT_SHA || '').trim().toLowerCase()
  if (!isFullSha(commitSha)) {
    report.checks.push(resultRecord(false, 'staging-commit-sha', 'missing-or-invalid'))
    return fail(EXIT_EXECUTION, 'staging-commit-sha-required')
  }
  report.stagingCommitSha = commitSha
  report.checks.push(resultRecord(true, 'staging-commit-sha', 'present'))

  // 3) Load and validate inputs before browser launch.
  const inputs = loadAndValidateInputs({ pointerPath, allowlistPath, knownDebtPath, outDir })
  if (!inputs.ok) {
    report.checks.push(resultRecord(false, 'inputs', inputs.reason, { failures: inputs.failures || [] }))
    return fail(EXIT_EXECUTION, inputs.reason)
  }
  report.baselineManifestSha256 = inputs.manifestSha256
  report.baselineDirectory = inputs.pointer.baselineDirectory
  report.checks.push(resultRecord(true, 'inputs', `baseline=${inputs.pointer.baselineDirectory} captures=${EXPECTED_CAPTURE_COUNT}`))

  // 4) Credentials only after origin+inputs validation.
  const email = process.env.TEST_USER_EMAIL
  const password = process.env.TEST_USER_PASSWORD
  if (!email || !password) {
    report.checks.push(resultRecord(false, 'credentials', 'missing-test-user-credentials'))
    return fail(EXIT_EXECUTION, 'missing-test-user-credentials')
  }
  report.checks.push(resultRecord(true, 'credentials', 'present'))

  // 5) axe source must exist.
  try { resolveAxeSource() } catch {
    report.checks.push(resultRecord(false, 'axe-source', 'missing'))
    return fail(EXIT_EXECUTION, 'axe-source-missing')
  }
  report.checks.push(resultRecord(true, 'axe-source', 'present'))

  const enrollmentMissing = enrollment.prerequisites({...process.env, BASE_URL: baseUrl})
  if (enrollmentMissing.length) {
    report.enrollment = {ok: false, reason: 'enrollment-prerequisites-missing',
      diagnostic: {step: 'prerequisites', reason: 'enrollment-prerequisites-missing'}}
    report.checks.push(resultRecord(false, 'enrollment-prerequisites', 'missing', {missing: enrollmentMissing}))
    return fail(EXIT_REGRESSION, 'enrollment-prerequisites-missing')
  }

  // 6) Live capture (shared visual baseline implementation) with axe observer.
  const { chromium } = require(path.join(process.env.NODE_PATH ? process.env.NODE_PATH.split(path.delimiter)[0] : '/srv/ops/qa/node_modules', 'playwright'))
  const { chromiumLaunchOptions } = require('./browser-launch.cjs')
  fs.mkdirSync(outDir, { recursive: true })

  const rec = makeRecorder()
  const installNetworkGuard = async () => {} // visual-baseline installs its own guard
  let browser
  try {
    browser = await chromium.launch(chromiumLaunchOptions())
  } catch (err) {
    report.checks.push(resultRecord(false, 'browser-launch', 'failed'))
    return fail(EXIT_EXECUTION, 'browser-launch-failed')
  }

  runnerSession = createRunnerSession({env: {...process.env, BASE_URL: baseUrl}})
  let visualOk = false
  try {
    await runnerSession.ready()
    const enrollmentResult = await runEnrollmentCheck({env: {...process.env, BASE_URL: baseUrl}, browser, outDir: path.join(outDir, 'enrollment'), runnerSession})
    if (recordEnrollmentCheck(report, enrollmentResult) !== EXIT_PASS) return fail(EXIT_REGRESSION, 'enrollment-e2e-failed')
    const contentTheme = await require('./content-theme.cjs').runContentTheme({
      browser, outDir: path.join(outDir, 'content-theme'), baseUrl, runnerSession,
    })
    report.checks.push(resultRecord(contentTheme.result === 'OK', 'content-theme',
      `${contentTheme.cells.length}/20 captures; ${contentTheme.failures.length} failures`))
    if (contentTheme.result !== 'OK') return fail(EXIT_REGRESSION, 'content-theme-regression')
    visualOk = await baseline.runVisualBaselineCase({
      browser,
      installNetworkGuard,
      record: rec.record,
      note: () => {},
      redact: rec.redact,
      baseUrl,
      outDir,
      target,
      runnerSession,
      expectedLearnerId: runnerSession.withLearnerIdentity(identity => identity.id),
      observer: runAxeObserver,
    })
    if (args['site-shell'] === 'true') {
      const shell = require('./site-shell.cjs')
      const shellResult = await shell.runShardedSiteShell(outDir, 8, {baseUrl, runnerSession,
        publicOnly: true, env: {...process.env, BASE_URL: baseUrl}})
      report.checks.push(resultRecord(shellResult.ok, 'site-shell', shellResult.ok ? 'ok' : 'failed'))
      if (!shellResult.ok) return fail(EXIT_REGRESSION, 'site-shell-regression')
    }
  } catch (err) {
    report.checks.push(resultRecord(false, 'visual-baseline-run', 'exception'))
    report.finishedAt = new Date().toISOString()
    // still try to write machine-readable result
    try { writeJson(path.join(outDir, 'gate-result.json'), fail(EXIT_EXECUTION, 'visual-baseline-exception')) } catch {}
    return fail(EXIT_EXECUTION, 'visual-baseline-exception')
  } finally {
    if (browser) await browser.close().catch(() => {})
  }

  // 7) Read candidate manifest produced by the visual baseline case.
  const candidateManifestPath = path.join(outDir, 'baseline', 'manifest.json')
  const candidateRead = safeJsonRead(candidateManifestPath, 'candidate-manifest')
  if (!candidateRead.ok) {
    report.checks.push(resultRecord(false, 'candidate-manifest', candidateRead.reason))
    const out = fail(EXIT_EXECUTION, 'candidate-manifest-missing')
    try { writeJson(path.join(outDir, 'gate-result.json'), out) } catch {}
    return out
  }

  // 8) Evaluate visual + axe.
  const evaluation = evaluateCandidate({
    candidateDir: outDir,
    candidateManifest: candidateRead.value,
    baselineFiles: inputs.baselineFiles,
    allowlistEntries: inputs.allowlist.entries,
    knownDebtEntries: inputs.knownDebt.entries,
    acceptedGaps: inputs.acceptedGaps,
  })

  report.visual = {
    results: evaluation.visualResults.map((r) => ({
      cell: r.cell, status: r.status, reason: r.reason || null,
      identicalBytes: r.identicalBytes === true,
      identicalPixels: r.identicalPixels === true,
      allowed: r.allowed === true,
      baselineSha256: r.baselineSha256 || null,
      candidateSha256: r.candidateSha256 || null,
      evidenceRef: r.evidenceRef || null,
    })),
  }
  report.axe = {
    results: evaluation.axeResults.map((r) => ({
      cell: r.cell, pageKey: r.pageKey, status: r.status, reason: r.reason || null,
      seriousCriticalCount: Array.isArray(r.seriousCritical) ? r.seriousCritical.length : 0,
      seriousCritical: (r.seriousCritical || []).map((n) => ({ section: n.section, rule: n.rule, impact: n.impact, target: n.target })),
      reported: r.reported || { wcag: [], bestPractice: [] },
      incomplete: r.incomplete || { wcag: [], bestPractice: [] },
    })),
    incompleteCount: evaluation.incompleteNodes.length,
  }
  report.summary = {
    ...evaluation.summary,
    visualBaselineOk: visualOk === true,
    captureRecordCount: summarizeResults(rec.results).total,
    captureFailureCount: summarizeResults(rec.results).failed,
  }
  report.checks.push(resultRecord(evaluation.errors.length === 0, 'candidate-shape', evaluation.errors.length === 0 ? 'ok' : 'invalid', { errors: evaluation.errors }))
  report.checks.push(resultRecord(evaluation.summary.visualFail === 0, 'visual', `${evaluation.summary.visualPass}/${evaluation.summary.cells} pass`))
  report.checks.push(resultRecord(evaluation.summary.axeFail === 0, 'axe', `${evaluation.summary.axePass}/${evaluation.summary.cells} pass`))

  // The gate fails if the visual baseline case itself reported failure.
  const captureFailures = rec.results.filter(isFailure)
  if (!visualOk || captureFailures.length > 0) {
    report.checks.push(resultRecord(false, 'visual-baseline-captures', `${captureFailures.length} capture failures`))
  } else {
    report.checks.push(resultRecord(true, 'visual-baseline-captures', `${rec.results.length} captures ok`))
  }

  const gatePass = evaluation.ok && visualOk && rec.results.length > 0 && captureFailures.length === 0 && report.enrollment?.ok === true
  const exitCode = gatePass ? EXIT_PASS : EXIT_REGRESSION
  const out = fail(exitCode, gatePass ? 'pass' : (evaluation.errors.length ? 'candidate-invalid' : 'regression-detected'))
  if (gatePass) out.status = 'pass'

  try { writeJson(path.join(outDir, 'gate-result.json'), out) } catch (err) {
    return fail(EXIT_EXECUTION, 'result-write-failed')
  }

  // Short human summary (counts only, no secrets/DOM/text).
  // "incomplete rule observations" counts rule observations (entries), not axe node/target count.
  const summaryLines = formatGateSummaryLines({
    status: out.status,
    reason: out.reason,
    visualPass: evaluation.summary.visualPass,
    visualFail: evaluation.summary.visualFail,
    cells: evaluation.summary.cells,
    axePass: evaluation.summary.axePass,
    axeFail: evaluation.summary.axeFail,
    incompleteRuleObservations: evaluation.summary.incompleteRuleObservations ?? evaluation.summary.incompleteCount,
    captureRecords: rec.results.length,
    captureFailures: captureFailures.length,
  })
  try { fs.writeFileSync(path.join(outDir, 'gate-summary.txt'), summaryLines.join('\n') + '\n') } catch {}
  return out
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv)
  const report = await runGate(args)
  // counts-only stdout
  const safe = {
    status: report.status,
    reason: report.reason,
    exitCode: report.exitCode,
    enrollment: report.enrollment || null,
    session: report.session,
    visual: report.summary ? { pass: report.summary.visualPass, fail: report.summary.visualFail, cells: report.summary.cells } : null,
    axe: report.summary ? { pass: report.summary.axePass, fail: report.summary.axeFail, incomplete: report.summary.incompleteCount, incompleteRuleObservations: report.summary.incompleteRuleObservations ?? report.summary.incompleteCount } : null,
  }
  try {
    const outDir = checkLiveOrigin({ target: args.target || process.env.TARGET, baseUrl: args.baseUrl || args['base-url'] || process.env.BASE_URL }).ok && path.resolve(String(args.outDir || args['out-dir'] || process.env.OUT_DIR || ''))
    if (outDir && outDir !== path.resolve('')) {
      fs.mkdirSync(outDir, { recursive: true })
      writeJson(path.join(outDir, 'gate-result.json'), report)
    }
  } catch {}
  process.stdout.write(JSON.stringify(safe) + '\n')
  process.exitCode = report.exitCode
}

module.exports = {
  STAGING_ORIGIN,
  EXPECTED_CAPTURE_COUNT,
  EXPECTED_LEARNER_ID,
  EXIT_PASS,
  EXIT_EXECUTION,
  EXIT_REGRESSION,
  sha256Buffer,
  sha256File,
  isSha256Hex,
  isFullSha,
  cellKey,
  captureCellKey,
  safeJsonRead,
  isSafeRelativePath,
  containedPath,
  sameStringSet,
  parseArgs,
  checkLiveOrigin,
  expectedCellKeys,
  validatePointer,
  validateManifestShape,
  validateBaselineIntegrity,
  acceptedGapMap,
  validateAllowlist,
  validateKnownDebt,
  comparePngBuffers,
  evaluateVisualDiff,
  normalizeAxeRule,
  validateAxeResultShape,
  evaluateAxeForCell,
  evaluateCandidate,
  loadAndValidateInputs,
  runAxeObserver,
  formatGateSummaryLines,
  googleQaPrerequisites,
  runGoogleRegistrationCheck,
  runEnrollmentCheck,
  recordEnrollmentCheck,
  runGate,
  main,
}

if (require.main === module) {
  main().catch((err) => {
    const reason = err && typeof err.code === 'string' ? err.code : 'unhandled-error'
    process.stdout.write(JSON.stringify({ status: 'fail', reason, exitCode: EXIT_EXECUTION }) + '\n')
    process.exit(EXIT_EXECUTION)
  })
}
