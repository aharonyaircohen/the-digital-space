#!/usr/bin/env node
'use strict'

// Standalone final email audit for delivery artifacts. Inputs are read-only:
// this tool only reads them, and every address it writes is masked. Only an
// unmasked address outside the configured test-domain policy blocks the scan.

// CommonJS is required for the standalone installed entrypoint; the repository's
// Next ESLint config forbids require() imports in general.
/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('node:fs')
const path = require('node:path')
const { TextDecoder } = require('node:util')

const SCHEMA_VERSION = 1
const DEFAULT_CONFIG = '/srv/ops/codex/test-email-domains.txt'
const DEFAULT_OUTPUT = path.join('evidence', 'fin-email-audit.json')
const USAGE = [
  'Usage: fin-email-audit [--config FILE] [--output FILE] [--] INPUT...',
  '',
  'Scan UTF-8 text files and directories for email addresses and write a masked JSON report.',
  'Only unmasked addresses outside the configured test-domain policy block the scan.',
  '',
  'Options:',
  '  --config FILE  test-domain policy (default /srv/ops/codex/test-email-domains.txt)',
  '  --output FILE  JSON report path (default evidence/fin-email-audit.json)',
  '  --help         show this help',
  '  --             treat every following argument as an input path',
].join('\n')

// Fixed codes only: never carry raw exception text across the boundary.
class AuditError extends Error {
  constructor(code, filePath) {
    super(code)
    this.code = code
    this.filePath = filePath
  }
}

// ---------------------------------------------------------------------------
// Email discovery and masking (one boundary shared by scanning and evidence).
// ---------------------------------------------------------------------------

// Decode only %40 and \uXXXX spellings for matching; spans map back to the
// original text so masks and line numbers always refer to the source.
function projection(text) {
  const chars = []
  const spans = []
  const token = /\\+(?:u([0-9a-f]{4}))?|%40|[\s\S]/gi
  for (const match of text.matchAll(token)) {
    if (!match[1] && match[0][0] === '\\') {
      // Consume a whole backslash run once instead of retrying each suffix.
      for (let i = 0; i < match[0].length; i++) {
        chars.push('\\')
        spans.push([match.index + i, match.index + i + 1])
      }
      continue
    }
    const value = match[1] ? String.fromCharCode(parseInt(match[1], 16)) : /^%40$/i.test(match[0]) ? '@' : match[0]
    chars.push(value)
    spans.push([match.index, match.index + match[0].length])
  }
  return { text: chars.join(''), spans }
}

// Local-part and domain grammar shared by address discovery and the
// bare-suffix / non-address checks.
const LOCAL_SOURCE = "[a-z0-9.!#$%&'*+/=?^_`{|}~-]"
const DOMAIN_SOURCE = '[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+'
const LOCAL_PART_CHAR = new RegExp(LOCAL_SOURCE, 'i')
const NUMERIC_VERSION_DOMAIN = /^\d+(?:\.\d+)+$/
const BARE_NOREPLY_DOMAIN = 'users.noreply.github.com'

// Conservative bounded matching, following the QA sanitizer style: consume
// each maximal local-part run once and anchor the domain only after an @.
function* emailMatches(text) {
  const local = new RegExp(LOCAL_SOURCE + '+', 'gi')
  const domain = new RegExp(DOMAIN_SOURCE, 'iy')
  let match
  while ((match = local.exec(text))) {
    if (text[local.lastIndex] !== '@') continue
    domain.lastIndex = local.lastIndex + 1
    const tail = domain.exec(text)
    if (!tail) continue
    yield { start: match.index, end: domain.lastIndex, address: match[0] + '@' + tail[0] }
    local.lastIndex = domain.lastIndex
  }
}

// A bare noreply suffix has no substantive local part: at most a run of quote
// delimiters sits before the at sign. The full domain must match, so neither a
// suffix of a longer domain nor a local part hidden behind a quote qualifies.
function* bareNoreplyMatches(text) {
  const domain = new RegExp(DOMAIN_SOURCE, 'iy')
  const at = /@/g
  let match
  while ((match = at.exec(text))) {
    domain.lastIndex = match.index + 1
    const tail = domain.exec(text)
    if (!tail || tail[0].toLowerCase() !== BARE_NOREPLY_DOMAIN) continue
    let index = match.index - 1
    while (index >= 0 && (text[index] === "'" || text[index] === '"')) index--
    if (index >= 0 && LOCAL_PART_CHAR.test(text[index])) continue
    yield { start: match.index, end: domain.lastIndex, address: '@' + tail[0] }
  }
}

// One occurrence per discovered token, from the raw and the encoded view.
// Overlapping matches merge, so a suffix of an address is never counted as a
// new one.
function discoverOccurrences(text) {
  const decoded = projection(text)
  const candidates = [...emailMatches(text), ...bareNoreplyMatches(text)]
  for (const match of [...emailMatches(decoded.text), ...bareNoreplyMatches(decoded.text)]) {
    let start = decoded.spans[match.start][0]
    if (match.address.startsWith('@')) {
      // Include encoded delimiters in a decoded bare suffix's source span.
      // Otherwise their escape digits look like an earlier raw local part and
      // win overlap deduplication (for example a Unicode-escaped colon).
      let index = match.start - 1
      while (index >= 0 && (decoded.text[index] === "'" || decoded.text[index] === '"')) {
        start = decoded.spans[index][0]
        index--
      }
      if (index >= 0 && decoded.spans[index][1] - decoded.spans[index][0] > 1) {
        start = decoded.spans[index][0]
      }
    }
    candidates.push({
      start,
      end: decoded.spans[match.end - 1][1],
      address: match.address,
    })
  }
  candidates.sort((a, b) => a.start - b.start || b.end - a.end)
  const occurrences = []
  let lastEnd = -1
  for (const candidate of candidates) {
    if (candidate.start < lastEnd) continue
    occurrences.push(candidate)
    lastEnd = candidate.end
  }
  return occurrences
}

function splitAddress(address) {
  const at = address.lastIndexOf('@')
  return { local: address.slice(0, at), domain: address.slice(at + 1) }
}

// A trailing *** before @ is an existing mask (xx***@domain), not an address.
function isMasked(address) {
  return /\*{3,}$/.test(splitAddress(address).local)
}

// A discovered token that is not an address: a package@numeric-version token,
// or a bare noreply suffix whose local part is only quote delimiters (or none).
function isNonAddress(address) {
  const { local, domain } = splitAddress(address)
  if (NUMERIC_VERSION_DOMAIN.test(domain)) return true
  return domain.toLowerCase() === BARE_NOREPLY_DOMAIN && /^'*$/.test(local)
}

// First two local characters (or fewer when the local part is shorter) + ***.
function maskAddress(address) {
  const { local, domain } = splitAddress(address)
  return local.slice(0, 2) + '***@' + domain
}

// Every text boundary (paths, diagnostics) goes through this.
function maskText(text) {
  const occurrences = discoverOccurrences(String(text))
  let out = ''
  let cursor = 0
  for (const occurrence of occurrences) {
    out += text.slice(cursor, occurrence.start)
    out += isMasked(occurrence.address) ? text.slice(occurrence.start, occurrence.end) : maskAddress(occurrence.address)
    cursor = occurrence.end
  }
  return out + text.slice(cursor)
}

// Path separators are in the local-part character class, so mask each path
// segment on its own: the file name keeps its shape around the address.
function maskPath(filePath) {
  return String(filePath).split(path.sep).map(segment => maskText(segment)).join(path.sep)
}

// ---------------------------------------------------------------------------
// Policy
// ---------------------------------------------------------------------------

const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/

function parsePolicy(text) {
  const rules = []
  const seen = new Set()
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const wildcard = line.startsWith('*.')
    const domain = (wildcard ? line.slice(2) : line).toLowerCase()
    const labels = domain.split('.')
    if (!domain || labels.some(label => !DOMAIN_LABEL.test(label))) throw new AuditError('CONFIG_INVALID')
    const key = (wildcard ? '*.' : '') + domain
    if (seen.has(key)) continue
    seen.add(key)
    rules.push({ wildcard, domain })
  }
  return rules
}

function isTestDomain(domain, rules) {
  const normalized = domain.toLowerCase()
  return rules.some(rule => rule.wildcard ? normalized.endsWith('.' + rule.domain) : normalized === rule.domain)
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

function statIfExists(file, followSymlinks = true) {
  try {
    return followSymlinks ? fs.statSync(file) : fs.lstatSync(file)
  } catch {
    return null
  }
}

function identity(stat) {
  return `${stat.dev}:${stat.ino}`
}

// Resolve symlinked ancestors even when the leaf does not exist yet, so an
// output can be compared with inputs and the config before anything is written.
function resolveThroughExisting(file) {
  let current = path.resolve(file)
  const tail = []
  while (true) {
    try {
      return path.join(fs.realpathSync(current), ...tail)
    } catch {
      const parent = path.dirname(current)
      if (parent === current) return path.resolve(file)
      tail.unshift(path.basename(current))
      current = parent
    }
  }
}

function assertOutputSeparate(outputPath, configPath, inputs) {
  const outputResolved = resolveThroughExisting(outputPath)
  const outputStat = statIfExists(outputPath, false)
  // Refuse even dangling output symlinks before scanning: following one can
  // overwrite an artifact discovered inside a directory, or create its target.
  if (outputStat && outputStat.isSymbolicLink()) throw new AuditError('OUTPUT_COLLISION', outputPath)
  // Writing a hardlinked report also changes every alias, which may be an
  // artifact not yet discovered (or hidden behind an earlier scan error).
  if (outputStat && outputStat.nlink > 1) throw new AuditError('OUTPUT_COLLISION', outputPath)
  for (const candidate of [configPath, ...inputs]) {
    if (resolveThroughExisting(candidate) === outputResolved) throw new AuditError('OUTPUT_COLLISION', outputPath)
    if (!outputStat) continue
    const candidateStat = statIfExists(candidate)
    if (candidateStat && identity(candidateStat) === identity(outputStat)) throw new AuditError('OUTPUT_COLLISION', outputPath)
  }
}

function readUtf8(file, codes) {
  let buffer
  try {
    buffer = fs.readFileSync(file)
  } catch {
    throw new AuditError(codes.unreadable, file)
  }
  if (buffer.includes(0)) throw new AuditError(codes.binary, file)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    throw new AuditError(codes.invalid, file)
  }
}

function loadPolicy(configPath) {
  const stat = statIfExists(configPath)
  if (!stat) throw new AuditError('CONFIG_MISSING', configPath)
  if (!stat.isFile()) throw new AuditError('CONFIG_UNSUPPORTED', configPath)
  const text = readUtf8(configPath, { unreadable: 'CONFIG_UNREADABLE', binary: 'CONFIG_INVALID', invalid: 'CONFIG_INVALID' })
  return parsePolicy(text)
}

function sortedEntries(dir) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    throw new AuditError('INPUT_UNREADABLE', dir)
  }
  return entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
}

function collectFiles(input, outputIdentity, files, seen) {
  let stat
  try {
    stat = fs.lstatSync(input)
  } catch {
    throw new AuditError('INPUT_MISSING', input)
  }
  if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) throw new AuditError('INPUT_UNSUPPORTED', input)
  if (stat.isDirectory()) {
    for (const entry of sortedEntries(input)) {
      const child = path.join(input, entry.name)
      if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) throw new AuditError('INPUT_UNSUPPORTED', child)
      if (entry.isDirectory()) collectFiles(child, outputIdentity, files, seen)
      else addFile(child, outputIdentity, files, seen)
    }
    return
  }
  addFile(input, outputIdentity, files, seen)
}

// Deduplicate by file identity and skip only the designated output report.
function addFile(file, outputIdentity, files, seen) {
  const stat = statIfExists(file)
  if (!stat) throw new AuditError('INPUT_UNREADABLE', file)
  const key = identity(stat)
  if (key === outputIdentity || seen.has(key)) return
  seen.add(key)
  files.push(file)
}

function discoverInputs(inputs, outputPath) {
  const outputStat = statIfExists(outputPath)
  const outputIdentity = outputStat ? identity(outputStat) : null
  const files = []
  const seen = new Set()
  for (const input of inputs) collectFiles(input, outputIdentity, files, seen)
  return files
}

// ---------------------------------------------------------------------------
// Scan and report
// ---------------------------------------------------------------------------

function scanFile(file, rules) {
  const text = readUtf8(file, { unreadable: 'INPUT_UNREADABLE', binary: 'INPUT_BINARY', invalid: 'INPUT_INVALID_UTF8' })
  const maskedPath = maskPath(file)
  const findings = []
  let alreadyMasked = 0
  let ignoredNonAddress = 0
  let line = 1
  let cursor = 0
  for (const occurrence of discoverOccurrences(text)) {
    for (let i = cursor; i < occurrence.start; i++) if (text.charCodeAt(i) === 10) line++
    cursor = occurrence.start
    if (isMasked(occurrence.address)) {
      alreadyMasked++
      continue
    }
    if (isNonAddress(occurrence.address)) {
      ignoredNonAddress++
      continue
    }
    const classification = isTestDomain(splitAddress(occurrence.address).domain, rules) ? 'ignoredTestDomain' : 'blockingNonTestDomain'
    findings.push({ path: maskedPath, line, maskedAddress: maskAddress(occurrence.address), classification })
  }
  return { findings, alreadyMasked, ignoredNonAddress }
}

function errorEntry(error) {
  const entry = { code: error.code }
  if (error.filePath) entry.path = maskPath(error.filePath)
  return entry
}

function asAuditError(error) {
  return error instanceof AuditError ? error : new AuditError('INTERNAL_ERROR')
}

function writeReport(outputPath, report) {
  try {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true })
    fs.writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n')
    return true
  } catch {
    return false
  }
}

function execute(options) {
  const outputPath = path.resolve(options.output)
  const configPath = path.resolve(options.config)
  const report = {
    schemaVersion: SCHEMA_VERSION,
    passed: true,
    scannedFiles: 0,
    unmaskedEmailOccurrences: 0,
    ignoredTestDomain: 0,
    blockingNonTestDomain: 0,
    ignoredNonAddress: 0,
    alreadyMasked: 0,
    findings: [],
    errors: [],
  }
  let exitCode = 0
  let writable = true
  try {
    assertOutputSeparate(outputPath, configPath, options.inputs)
    const rules = loadPolicy(configPath)
    for (const file of discoverInputs(options.inputs, outputPath)) {
      const result = scanFile(file, rules)
      report.scannedFiles++
      report.alreadyMasked += result.alreadyMasked
      report.ignoredNonAddress += result.ignoredNonAddress
      for (const finding of result.findings) {
        report.findings.push(finding)
        if (finding.classification === 'ignoredTestDomain') report.ignoredTestDomain++
        else report.blockingNonTestDomain++
      }
    }
  } catch (error) {
    const failure = asAuditError(error)
    report.errors.push(errorEntry(failure))
    exitCode = 2
    // Never write a report over, or through, an input or the config.
    if (failure.code === 'OUTPUT_COLLISION') writable = false
  }
  report.unmaskedEmailOccurrences = report.ignoredTestDomain + report.blockingNonTestDomain
  report.passed = report.errors.length === 0 && report.blockingNonTestDomain === 0
  if (exitCode === 0 && !report.passed) exitCode = 1
  if (writable && !writeReport(outputPath, report)) {
    process.stderr.write('fin-email-audit: error: OUTPUT_WRITE_FAILED\n')
    return 2
  }
  if (report.errors.length > 0) process.stderr.write(`fin-email-audit: error: ${report.errors.map(entry => entry.code).join(', ')}\n`)
  return exitCode
}

function parseArgs(argv) {
  const options = { config: DEFAULT_CONFIG, output: DEFAULT_OUTPUT, inputs: [], help: false }
  let literal = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (literal) {
      options.inputs.push(arg)
    } else if (arg === '--') {
      literal = true
    } else if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--config' || arg === '--output') {
      const value = argv[++i]
      if (value === undefined || value === '') throw new AuditError('USAGE')
      options[arg.slice(2)] = value
    } else if (arg.startsWith('-')) {
      throw new AuditError('USAGE')
    } else {
      options.inputs.push(arg)
    }
  }
  if (!options.help && options.inputs.length === 0) throw new AuditError('USAGE')
  return options
}

function main(argv) {
  let options
  try {
    options = parseArgs(argv)
  } catch {
    process.stderr.write('fin-email-audit: error: USAGE\n')
    process.stderr.write(USAGE + '\n')
    return 2
  }
  if (options.help) {
    process.stdout.write(USAGE + '\n')
    return 0
  }
  return execute(options)
}

module.exports = { projection, emailMatches, discoverOccurrences, maskAddress, maskText, maskPath, isMasked, parsePolicy, isTestDomain, main }

if (require.main === module) process.exitCode = main(process.argv.slice(2))
