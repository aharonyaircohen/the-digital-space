// Shared text boundary. Never return an unsanitized value after a conversion failure.
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const FAILURE = '[QA output withheld: sanitization failed]'
const CAPTURE_LIMIT = 1024 * 1024

// Decode a matching projection only; untouched text keeps its original bytes/escaping.
function projection(text) {
  const chars = [], spans = []
  // Consume a whole backslash run even without a Unicode escape, avoiding a
  // retry of the same suffix at every backslash. Keep one span per code unit.
  const token = /\\+(?:u([0-9a-f]{4}))?|%40|[\s\S]/gi
  for (const match of text.matchAll(token)) {
    if (!match[1] && match[0][0] === '\\') {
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
function escapeRegex(text) { return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }
function* emailMatches(text) {
  // Consume each maximal local-part run once. Only attempt the anchored domain
  // after an actual @; an ordinary long word must never trigger suffix retries.
  const local = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+/gi
  const domain = /[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+/iy
  let match
  while ((match = local.exec(text))) {
    if (text[local.lastIndex] !== '@') continue
    domain.lastIndex = local.lastIndex + 1
    const tail = domain.exec(text)
    if (!tail) continue
    match[0] += '@' + tail[0]
    yield match
    local.lastIndex = domain.lastIndex
  }
}
function* healthcheckMatches(text) {
  // Consume URL candidates before checking the marker. Repeated URL prefixes
  // in one token are inspected once even when hc-ping is absent.
  for (const match of text.matchAll(/https?:\/\/[^\s"'<>]*/gi)) {
    if (/hc-ping/i.test(match[0])) yield match
  }
}
function sanitize(text, env) {
  const decoded = projection(text)
  const patterns = [{ matches: emailMatches, replacement: '[REDACTED]' }]
  for (const [key, value] of Object.entries(env)) {
    if (!value || typeof value !== 'string') continue
    const flags = /(?:^|_)EMAIL$/.test(key) ? 'gi' : /(?:PASSWORD|HEALTH_TOKEN|HC_PING_URL)$/.test(key) ? 'g' : null
    if (!flags) continue
    // Serialized text can escape a literal backslash in a configured value.
    // Match that spelling without decoding or changing the configured secret.
    for (const spelling of new Set([value, JSON.stringify(value).slice(1, -1)])) {
      patterns.push({ regex: new RegExp(escapeRegex(spelling), flags), replacement: '[REDACTED]' })
    }
  }
  patterns.push(
    { regex: /Bearer\s+[A-Za-z0-9._\-~+/]+=*/gi, replacement: 'Bearer [REDACTED]' },
    { matches: healthcheckMatches, replacement: '[REDACTED_HC_URL]' },
  )
  const ranges = []
  for (const { regex, matches = value => value.matchAll(regex), replacement } of patterns) {
    // Configured values can contain literal encoding syntax. Search the raw
    // spelling too; decoding only the input would hide those exact secrets.
    for (const match of matches(text)) {
      ranges.push({ start: match.index, end: match.index + match[0].length, replacement })
    }
    for (const match of matches(decoded.text)) {
      ranges.push({ start: decoded.spans[match.index][0], end: decoded.spans[match.index + match[0].length - 1][1], replacement })
    }
  }
  ranges.sort((a, b) => a.start - b.start || b.end - a.end)
  let out = '', cursor = 0
  for (let i = 0; i < ranges.length; i++) {
    const range = ranges[i]
    if (range.start < cursor) continue
    // Both views use original coordinates. Merge before replacing, so overlaps
    // (including a secret containing an encoded email) cannot leave a suffix.
    let end = range.end
    while (i + 1 < ranges.length && ranges[i + 1].start < end) end = Math.max(end, ranges[++i].end)
    out += text.slice(cursor, range.start) + range.replacement
    cursor = end
  }
  return out + text.slice(cursor)
}
function redact(value, env = process.env) {
  try { return sanitize(String(value == null ? '' : value), env) } catch { return FAILURE }
}
function redactDeep(value, env = process.env) {
  try {
    const seen = new Set()
    function walk(item) {
      if (typeof item === 'string') return sanitize(item, env)
      if (item && typeof item === 'object') {
        if (seen.has(item)) throw new Error('cycle')
        seen.add(item)
        const out = Array.isArray(item) ? [] : {}
        for (const key of Object.keys(item)) Object.defineProperty(out, sanitize(key, env), { value: walk(item[key]), enumerable: true, configurable: true, writable: true })
        seen.delete(item)
        return out
      }
      if (typeof item === 'bigint' || typeof item === 'function' || typeof item === 'symbol') throw new Error('unsupported')
      return item
    }
    return walk(value)
  } catch { return FAILURE }
}
function sanitizeJson(value, env = process.env) {
  try { return JSON.stringify(redactDeep(value, env), null, 2) ?? JSON.stringify(FAILURE) } catch { return JSON.stringify(FAILURE) }
}
function writeTextFile(file, value, io = fs) {
  const safe = redact(value)
  try { io.writeFileSync(file, safe) } catch { throw new Error('QA text output write failed') }
}
function writeJsonFile(file, value, io = fs) {
  const safe = sanitizeJson(value)
  try { io.writeFileSync(file, safe) } catch { throw new Error('QA JSON output write failed') }
}
// Identity-bearing manifest fields must remain byte-for-byte stable. Refuse an
// unsafe manifest rather than silently changing the meaning of its captures.
function writeManifestFile(file, value, io = fs) {
  let safe
  try {
    safe = sanitizeJson(value)
    // buildManifest/buildMatrix/buildCapture identities and provenance. Protect
    // whole values so arrays (expectedPaths) and PNG/identity metadata stay exact.
    const identities = new Set([
      'schemaVersion', 'timestamp', 'stagingCommitSha', 'commitShaSource', 'commitShaRequired', 'commitShaOk',
      'pageKey', 'auth', 'width', 'height', 'isMobile', 'hasTouch',
      'theme', 'requestedTheme', 'appliedTheme', 'themeMechanism', 'colorScheme', 'storedTheme', 'cookieTheme',
      'file', 'screenshot', 'screenshotKind', 'png', 'sha256', 'identity',
      'routeTemplate', 'expectedPaths', 'requestedPath', 'finalPath',
    ])
    const seen = new Set()
    function check(item) {
      if (!item || typeof item !== 'object') return
      if (seen.has(item)) throw new Error('cycle')
      seen.add(item)
      for (const key of Object.keys(item)) {
        if (identities.has(key) && sanitizeJson(item[key]) !== JSON.stringify(item[key], null, 2)) throw new Error('identity')
        check(item[key])
      }
      seen.delete(item)
    }
    check(value)
    if (safe === JSON.stringify(FAILURE)) throw new Error('conversion')
  } catch { throw new Error('QA manifest output refused') }
  try { io.writeFileSync(file, safe) } catch { throw new Error('QA manifest output write failed') }
}
const safeConsole = {
  log: (...args) => process.stdout.write(args.map(value => redact(value)).join(' ') + '\n'),
  error: (...args) => process.stderr.write(args.map(value => redact(value)).join(' ') + '\n'),
}

// Buffer each stream up to a fixed budget. Nothing is emitted until complete, so
// arbitrary chunk splits (including UTF8 and escapes) cannot expose partial emails.
function capture(command, args, options = {}) {
  return new Promise(resolve => {
    let child
    try { child = spawn(command, args, { stdio: ['inherit', 'pipe', 'pipe'], env: options.env || process.env }) }
    catch { safeConsole.error(FAILURE); resolve(1); return }
    for (const [input, output] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
      let chunks = [], size = 0, overflow = false
      input.on('data', chunk => {
        size += chunk.length
        if (size > CAPTURE_LIMIT) { overflow = true; chunks = [] }
        else if (!overflow) chunks.push(chunk)
      })
      input.on('error', () => { overflow = true; chunks = [] })
      input.on('end', () => {
        try { output.write(overflow ? FAILURE + '\n' : redact(Buffer.concat(chunks).toString('utf8'), options.env || process.env)) }
        catch { output.write(FAILURE + '\n') }
      })
    }
    child.on('error', () => safeConsole.error(FAILURE))
    child.on('close', (code, signal) => resolve(code == null ? (signal ? 128 + (require('node:os').constants.signals[signal] || 1) : 1) : code))
  })
}
// Executable CJS entrypoints call this before loading optional dependencies.
function launchCaptured(file, args = process.argv.slice(2)) {
  const marker = 'QA_SANITIZER_ENTRY'
  if (process.env[marker] === file) return false
  void capture(process.execPath, [file, ...args], { env: { ...process.env, [marker]: file } }).then(code => { process.exitCode = code })
  return true
}
module.exports = { FAILURE, redact, redactDeep, sanitizeJson, writeTextFile, writeJsonFile, writeManifestFile, safeConsole, capture, launchCaptured }
if (require.main === module) {
  void (async () => {
    try {
      if (process.argv[2] === '--run' && process.argv[3]) process.exitCode = await capture(process.argv[3], process.argv.slice(4))
      else if (process.argv[2] === '--text') {
        // Bounded stdin keeps shell line writes independent of raw argv and paths.
        const chunks = []; let size = 0
        for await (const chunk of process.stdin) {
          size += chunk.length
          if (size > CAPTURE_LIMIT) throw new Error('limit')
          chunks.push(chunk)
        }
        process.stdout.write(redact(Buffer.concat(chunks).toString('utf8')))
      } else throw new Error('usage')
    } catch { safeConsole.error(FAILURE); process.exitCode = 1 }
  })()
}
