const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { createRequire } = require('node:module')
const { spawnSync } = require('node:child_process')
const source = fs.readFileSync(path.join(__dirname, 'post-deploy-qa.cjs'), 'utf8')
const localRequire = createRequire(path.join(__dirname, 'post-deploy-qa.cjs'))

test('R2 bounded ordinary tokens preserve actual capture and file output', async t => {
  const dir = fs.mkdtempSync(path.join(process.env.QA_R2_OUTPUT_ROOT || require('node:os').tmpdir(), 'qa-r2-'))
  const cli = path.join(__dirname, 'log-sanitizer.cjs')
  const cases = [
    ['word', 'a'.repeat(128 * 1024)],
    ['url', 'https://ordinary.invalid/'.repeat(5500)],
    ['backslashes', '\\'.repeat(128 * 1024)],
    ['email', 'A'.repeat(128 * 1024) + '%40EXAMPLE.INVALID', '[REDACTED]'],
    ['ping', 'before HTTPS://ordinary.invalid/https://HC-PING.example/id?tail=yes after', 'before [REDACTED_HC_URL] after'],
  ]
  t.diagnostic(`Synthetic persisted artifacts: ${dir}`)
  for (const [name, input, replacement] of cases) {
    const expected = replacement ?? input
    const fixture = path.join(dir, `${name}-input.txt`)
    fs.writeFileSync(fixture, input)
    for (const boundary of ['capture', 'file']) await t.test(`${name} ${boundary}`, () => {
      const file = path.join(dir, `${name}-${boundary}.txt`)
      const json = path.join(dir, `${name}-${boundary}.json`)
      const read = `const input=require('node:fs').readFileSync(${JSON.stringify(fixture)},'utf8');`
      const script = read + (boundary === 'capture'
        ? 'process.stdout.write(input);process.stderr.write(input)'
        : `const s=require(${JSON.stringify(cli)});s.writeTextFile(${JSON.stringify(file)},input);s.writeJsonFile(${JSON.stringify(json)},{value:input})`)
      // All potentially slow sanitization is inside a killable child, never the test process.
      const result = spawnSync(process.execPath, boundary === 'capture' ? [cli, '--run', process.execPath, '-e', script] : ['-e', script], {
        env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 2000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024,
      })
      assert.equal(result.error, undefined, `${name} ${boundary}: ${result.error?.code}`)
      assert.equal(result.status, 0)
      if (boundary === 'capture') {
        fs.writeFileSync(file, result.stdout)
        fs.writeFileSync(path.join(dir, `${name}-stderr.txt`), result.stderr)
        assert.equal(result.stderr, expected)
      } else assert.deepEqual(JSON.parse(fs.readFileSync(json, 'utf8')), { value: expected })
      assert.equal(fs.readFileSync(file, 'utf8'), expected)
    })
  }
})

test('generic discovery retains conservative email and healthcheck token boundaries', () => {
  const { redact } = require('./log-sanitizer.cjs')
  for (const [input, expected] of [
    ["!a+b/c=d?e@example.test-tail.invalid-", '[REDACTED]-'],
    ['a@b.c@d.e a@localhost a@-b.c a@b.c..', '[REDACTED]@d.e a@localhost a@-b.c [REDACTED]..'],
    ['<UPPER%40EXAMPLE.INVALID> \\u0061\\u0040b.c', '<[REDACTED]> [REDACTED]'],
    ['https://ordinary.invalid/hc-ping/path?x=1"tail', '[REDACTED_HC_URL]"tail'],
    ['hc-ping https://ordinary.invalid/ https://hc-ping.invalid/x', 'hc-ping https://ordinary.invalid/ [REDACTED_HC_URL]'],
    ['https://ordinary.invalid/https://HC-PING.invalid/x', '[REDACTED_HC_URL]'],
    ['https://ordinary.invalid/\\u0068c-ping/x', '[REDACTED_HC_URL]'],
  ]) assert.equal(redact(input, {}), expected, input)
})

test('R1 persisted literal configured secrets and encoded variants across all text boundaries', async t => {
  // Retain only synthetic artifacts for red/green inspection; never remove evidence.
  const dir = fs.mkdtempSync(path.join(process.env.QA_R1_OUTPUT_ROOT || require('node:os').tmpdir(), 'qa-r1-'))
  const env = { PATH: process.env.PATH }
  const rows = []
  const unicode = value => [...value].map(c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')).join('')
  for (const [kind, suffix, prefix] of [
    ['password', 'PASSWORD', 'SyntheticPassword'],
    ['token', 'HEALTH_TOKEN', 'SyntheticToken'],
    ['ping', 'HC_PING_URL', 'https://ping.invalid/SyntheticPing'],
    ['alias', 'EMAIL', 'SyntheticAlias'],
  ]) {
    for (const [spelling, literal] of [['percent', '%40'], ['unicode', '\\u0041']]) {
      const value = `${prefix}${literal}Tail${kind === 'alias' ? '@internal' : ''}`
      env[`R1_${kind.toUpperCase()}_${spelling.toUpperCase()}_${suffix}`] = value
      for (const [encoding, input] of [
        ['raw', value], ['unicode-all', unicode(value)],
        ['json-escaped', JSON.stringify(value).slice(1, -1)],
        ['encoded-at', unicode(value).replaceAll('\\u0040', '%40')],
      ]) rows.push({ id: `${kind}-${spelling}-${encoding}`, input, expected: '[REDACTED]' })
      // Email aliases are case insensitive; configured credentials/URLs are exact-case.
      for (const [encoding, input] of [['raw-upper', value.toUpperCase()], ['unicode-upper', unicode(value.toUpperCase())]]) {
        rows.push({ id: `${kind}-${spelling}-${encoding}`, input, expected: kind === 'alias' ? '[REDACTED]' : input })
      }
    }
  }
  // Overlaps must merge in original coordinates, including a raw match extending
  // beyond a projected email and a chain of overlapping configured credentials.
  env.R1_OVERLAP_PASSWORD = 'Overlap%40example.invalid!tail'
  env.R1_CHAIN_PASSWORD = 'chain%40start'
  env.R1_CHAIN_HEALTH_TOKEN = 'start\\u0041end'
  rows.push(
    { id: 'overlap', input: '前 Overlap%40example.invalid!tail 後', expected: '前 [REDACTED] 後' },
    { id: 'chain', input: 'before chain%40start\\u0041end after', expected: 'before [REDACTED] after' },
    { id: 'unrelated', input: 'quote " slash \\ keep \\u0042 and %40 /ordinary/path', expected: 'quote " slash \\ keep \\u0042 and %40 /ordinary/path' },
    { id: 'legacy', input: 'Bearer synthetic.bearer https://hc-ping.com/synthetic-id', expected: 'Bearer [REDACTED] [REDACTED_HC_URL]' },
  )
  const input = rows.map(row => `${row.id}: ${row.input}`).join('\n')
  const expected = rows.map(row => `${row.id}: ${row.expected}`).join('\n')
  const cli = path.join(__dirname, 'log-sanitizer.cjs')
  const textFile = path.join(dir, 'report.txt'), jsonFile = path.join(dir, 'report.json')
  const data = Object.fromEntries(rows.map(row => [row.id, { value: row.input, [row.input]: 'key-value' }]))
  const writer = `const s=require(${JSON.stringify(cli)});s.writeTextFile(${JSON.stringify(textFile)},${JSON.stringify(input)});s.writeJsonFile(${JSON.stringify(jsonFile)},${JSON.stringify(data)})`
  assert.equal(spawnSync(process.execPath, ['-e', writer], { env, encoding: 'utf8' }).status, 0)
  const stdoutFile = path.join(dir, 'stdout.txt'), stderrFile = path.join(dir, 'stderr.txt')
  const fds = [fs.openSync(stdoutFile, 'wx'), fs.openSync(stderrFile, 'wx')]
  try {
    const child = `const b=Buffer.from(${JSON.stringify(input)});for(const byte of b){process.stdout.write(Buffer.from([byte]));process.stderr.write(Buffer.from([byte]))}process.exitCode=7`
    assert.equal(spawnSync(process.execPath, [cli, '--run', process.execPath, '-e', child], { env, stdio: ['ignore', ...fds] }).status, 7)
  } finally { for (const fd of fds) fs.closeSync(fd) }
  t.diagnostic(`Synthetic persisted artifacts: ${dir}`)
  for (const [name, file] of [['text', textFile], ['captured stdout', stdoutFile], ['captured stderr', stderrFile]]) {
    await t.test(name, () => assert.equal(fs.readFileSync(file, 'utf8'), expected))
  }
  await t.test('JSON values, keys and escaping', () => {
    const parsed = JSON.parse(fs.readFileSync(jsonFile, 'utf8'))
    assert.deepEqual(parsed, Object.fromEntries(rows.map(row => [row.id, { value: row.expected, [row.expected]: 'key-value' }])))
  })
})

test('actual runner note, record and output boundaries remove synthetic emails', () => {
  const files = new Map(), output = []
  const helpers = source.slice(source.indexOf('function getEnv('), source.indexOf('async function screenshot('))
  const outputs = source.slice(source.indexOf('  const note ='), source.indexOf('  const attachErrorCollectors ='))
  const context = {
    require: localRequire, sanitizer: fs.existsSync(path.join(__dirname, 'log-sanitizer.cjs')) ? localRequire('./log-sanitizer.cjs') : undefined, process: { env: { TEST_USER_EMAIL: 'Runner.Person@example.invalid' } },
    fs: { mkdirSync() {}, writeFileSync: (name, value) => files.set(name, value) }, path,
    console: { log: value => output.push(value) },
    resultStatus: () => 'pass', isFailure: () => false, summarizeResults: () => ({}),
    target: 'staging', baseUrl: 'https://example.invalid/Runner.Person%40example.invalid',
    email: 'Runner.Person@example.invalid', outDir: '/synthetic',
    log: [], results: [], blocked: [], problems: [], consoleErrors: [],
  }
  vm.runInNewContext(`${helpers}\n${outputs}\nnote('Runner.Person@example.invalid Other.Person%40example.invalid'); record({scope:'synthetic',name:'test',detail:'OTHER.PERSON@example.invalid'}); writeOutputs({'Key.Person@example.invalid':'Value.Person@example.invalid'});`, context)
  for (const value of [...files.values(), ...output]) assert.doesNotMatch(value, /(?:runner|other|key|value)\.person/i)
  assert.equal(JSON.parse(files.get('/synthetic/qa-report.json')).testUserEmail, '[REDACTED]')
})

test('shared sanitizer encoding, JSON keys, failure boundaries and ordinary paths', () => {
  const s = require('./log-sanitizer.cjs')
  const email = 'Synthetic.Person@example.invalid'
  const unicode = [...email].map(c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')).join('')
  for (const value of [email, email.toUpperCase(), email.replace('@', '%40'), unicode, unicode.replaceAll('\\', '\\\\'), `${email} ${email}`]) {
    assert.doesNotMatch(s.redact(value), /synthetic|\\u00|%40/i)
  }
  const json = s.sanitizeJson({ [email]: `quote " slash \\ ${email}`, hash: '0123456789abcdef', file: 'baseline/cell-390.png' })
  assert.equal(JSON.parse(json)['[REDACTED]'], 'quote " slash \\ [REDACTED]')
  assert.equal(JSON.parse(json).hash, '0123456789abcdef')
  assert.doesNotThrow(() => JSON.parse(s.sanitizeJson({ key: 'quote \" password' }, { TEST_USER_PASSWORD: '\"' })))
  assert.equal(s.redact('word at /ordinary/path/file.txt @scope/package'), 'word at /ordinary/path/file.txt @scope/package')
  assert.equal(s.redact({ toString() { throw Error(email) } }), s.FAILURE)
  const writes = []
  s.writeTextFile('/synthetic', { toString() { throw Error(email) } }, { writeFileSync: (...args) => writes.push(args) })
  assert.equal(writes[0][1], s.FAILURE)
  const circular = {}; circular.self = circular
  assert.doesNotThrow(() => JSON.parse(s.sanitizeJson(circular)))
})

test('capture handles split UTF8/stdout/stderr, overflow, early errors and exit status', () => {
  const cli = path.join(__dirname, 'log-sanitizer.cjs')
  const code = `const b=Buffer.from('שלום Split.Person@example.invalid'); for(const c of b)process.stdout.write(Buffer.from([c])); process.stderr.write('Second.Person%'); process.stderr.write('40example.invalid'); process.exitCode=7`
  const result = spawnSync(process.execPath, [cli, '--run', process.execPath, '-e', code], { encoding: 'utf8', env: { PATH: process.env.PATH } })
  assert.equal(result.status, 7)
  assert.match(result.stdout, /שלום \[REDACTED\]/)
  assert.equal(result.stderr, '[REDACTED]')
  const large = spawnSync(process.execPath, [cli, '--run', process.execPath, '-e', "process.stdout.write('a'.repeat(2*1024*1024))"], { encoding: 'utf8', env: { PATH: process.env.PATH } })
  assert.equal(large.stdout, require('./log-sanitizer.cjs').FAILURE + '\n')
  const early = spawnSync(process.execPath, [cli, '--run', '/missing/Synthetic.Person@example.invalid'], { encoding: 'utf8', env: { PATH: process.env.PATH } })
  assert.notEqual(early.status, 0)
  assert.doesNotMatch(early.stderr, /Synthetic|example/)
})

test('all configured email aliases and existing secret protections share one boundary', () => {
  const s = require('./log-sanitizer.cjs')
  const env = {
    STAGING_ADMIN_QA_EMAIL: 'admin@internal', STAGING_LEARNER_QA_EMAIL: 'learner@internal',
    STAGING_TEST_USER_EMAIL: 'staging@internal', TEST_USER_EMAIL: 'user@internal',
    PROD_TEST_USER_EMAIL: 'prod@internal', Q3_TEST_EMAIL: 'q3@internal',
    TEST_USER_PASSWORD: 'synthetic-password', HEALTH_TOKEN: 'synthetic-token', HC_PING_URL: 'https://ping.invalid/synthetic-id',
  }
  for (const [key, value] of Object.entries(env)) assert.ok(!s.redact(value.toUpperCase(), key.endsWith('EMAIL') ? env : {}).includes('@internal'))
  assert.equal(s.redact(Object.values(env).join(' '), env), '[REDACTED] [REDACTED] [REDACTED] [REDACTED] [REDACTED] [REDACTED] [REDACTED] [REDACTED] [REDACTED]')
  assert.equal(s.redact('Bearer synthetic.bearer https://hc-ping.com/synthetic-id', {}), 'Bearer [REDACTED] [REDACTED_HC_URL]')
})

test('actual Q3 report file, CHI9 file boundaries and manifest/PNG identity stay safe', () => {
  const s = require('./log-sanitizer.cjs')
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'qa-sanitizer-'))
  try {
    const q3 = fs.readFileSync(path.join(__dirname, 'q3-account-name.cjs'), 'utf8')
    const start = q3.indexOf('function writeReport()')
    const end = q3.indexOf('function requirePlaywright()', start)
    vm.runInNewContext(q3.slice(start, end) + ';writeReport()', {
      fs, path, sanitizer: s, outDir: dir, report: { 'Key.Person@example.invalid': 'Value.Person@example.invalid' },
    })
    const report = fs.readFileSync(path.join(dir, 'q3-account-name-report.json'), 'utf8')
    assert.deepEqual(Object.keys(JSON.parse(report)).sort(), ['[REDACTED]', 'finishedAt'])
    for (const name of ['chi9-hero-colors.cjs', 'chi9-learner-art-render.cjs']) {
      const code = fs.readFileSync(path.join(__dirname, name), 'utf8')
      assert.doesNotMatch(code, /fs\.writeFileSync/)
      assert.match(code, /sanitizer\.write(?:Text|Json)File/)
      assert.match(code, /sanitizer.launchCaptured\(__filename\)/)
    }
    const visual = fs.readFileSync(path.join(__dirname, 'visual-baseline.cjs'), 'utf8')
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 255])
    const hash = require('node:crypto').createHash('sha256').update(bytes).digest('hex')
    const pngPath = path.join(dir, 'cell.png')
    // Execute the actual binary sink, separate from the text-only sanitizer.
    vm.runInNewContext(visual.match(/fs\.writeFileSync\(absolute, bytes\)/)[0], { fs, absolute: pngPath, bytes })
    assert.deepEqual(fs.readFileSync(pngPath), bytes)
    const manifest = { captures: [{ pageKey: 'cell', screenshot: 'cell.png', png: { sha256: hash }, title: 'Title.Person@example.invalid' }], stagingCommitSha: 'a'.repeat(40) }
    const manifestStart = visual.indexOf('  const writeManifest = () => {')
    const manifestEnd = visual.indexOf('  const cellKey =', manifestStart)
    vm.runInNewContext(visual.slice(manifestStart, manifestEnd) + ';writeManifest()', {
      fs, path, sanitizer: s, outDir: dir, OUTPUT_DIRNAME: '.', buildManifest: () => manifest,
      captureIdentity: { schemaVersion: 1, expectedLearnerId: 6, learnerClass: 'dedicated-id-6', identityVerified: true },
      commit: {}, screenshotKind: 'fullPage', captures: [], gaps: [], guardTotals: () => ({}), manifestWritten: false,
    })
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
    assert.equal(parsed.captures[0].png.sha256, hash)
    assert.equal(parsed.captures[0].screenshot, 'cell.png')
    assert.equal(parsed.captures[0].pageKey, 'cell')
    assert.equal(parsed.stagingCommitSha, manifest.stagingCommitSha)
    assert.equal(parsed.captures[0].title, '[REDACTED]')
    let writes = 0
    assert.throws(() => s.writeManifestFile('/synthetic', { pageKey: 'Identity.Person@example.invalid' }, { writeFileSync() { writes++ } }), /QA manifest output refused/)
    assert.equal(writes, 0)
    assert.throws(() => s.writeTextFile('/synthetic', 'safe', { writeFileSync() { throw Error('Private.Person@example.invalid') } }), /^Error: QA text output write failed$/)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) } // Only this test's own fixture directory.
})

test('CLI stdin split escapes and Node entrypoint early failures are sanitized', () => {
  const cli = path.join(__dirname, 'log-sanitizer.cjs')
  const stdin = spawnSync(process.execPath, [cli, '--text'], { input: JSON.stringify({ 'Escaped.Person@example.invalid': '\\u0041\\u0040example.invalid' }), encoding: 'utf8', env: { PATH: process.env.PATH } })
  assert.equal(stdin.status, 0)
  assert.equal(JSON.parse(stdin.stdout)['[REDACTED]'], '[REDACTED]')
  // Deliberately invalid URL fails before any browser launch or application request.
  const env = { PATH: process.env.PATH, BASE_URL: 'Invalid.Person@example.invalid', TARGET: 'staging', TEST_USER_EMAIL: 'User.Person@example.invalid', TEST_USER_PASSWORD: 'synthetic-password', HEALTH_TOKEN: 'synthetic-token', OUT_DIR: '/synthetic' }
  const result = spawnSync(process.execPath, [path.join(__dirname, 'post-deploy-qa.cjs')], { encoding: 'utf8', env })
  assert.notEqual(result.status, 0)
  assert.doesNotMatch(result.stdout + result.stderr, /(?:Invalid|User)\.Person|synthetic-password|synthetic-token/i)
})

test('complete runner writes sanitized real reports/logs and fatal files using mocked browser', async () => {
  const s = require('./log-sanitizer.cjs')
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'qa-runner-sanitizer-'))
  try {
    for (const fatal of [false, true]) {
      const outDir = path.join(root, fatal ? 'fatal' : 'normal')
      const output = []
      const env = { BASE_URL: 'https://example.invalid/Base.Person%40example.invalid', TARGET: 'staging', TEST_USER_EMAIL: 'Runner.Person@example.invalid', TEST_USER_PASSWORD: 'synthetic-password', HEALTH_TOKEN: 'synthetic-token', OUT_DIR: outDir, Q2_ONLY: 'lesson-names' }
      const payload = 'Log.Person@example.invalid UPPER.PERSON%40example.invalid \\u0045\\u0073\\u0063\\u0040example.invalid'
      const childProcess = { env, exitCode: 0, exit(code) { this.exitCode = code } }
      const mockRequire = name => {
        if (name === './log-sanitizer.cjs') return { ...s, safeConsole: { log: value => output.push(value), error: value => output.push(value) } }
        if (name === 'playwright') return { chromium: { launch: async () => { if (fatal) throw Error(payload); return { close: async () => {} } } } }
        if (name === './q2-lesson-names.cjs') return { runQ2LessonNames: async ({ note, record }) => { note(payload); record({ scope: 'synthetic', name: 'case', ok: true, detail: payload, 'Key.Person@example.invalid': 'Value.Person@example.invalid' }) } }
        return localRequire(name)
      }
      await vm.runInNewContext(`(function () { ${source.replace('\nmain().catch', '\nreturn main().catch')} })()`, { require: mockRequire, module: { exports: {} }, __filename: path.join(__dirname, 'post-deploy-qa.cjs'), process: childProcess, URL, Buffer, console: {}, setTimeout, clearTimeout, setInterval, clearInterval })
      const files = fs.readdirSync(outDir)
      assert.ok(files.includes('qa-report.json') && files.includes('qa-log.txt'))
      if (fatal) assert.ok(files.includes('qa-error.txt'))
      for (const name of files) assert.doesNotMatch(fs.readFileSync(path.join(outDir, name), 'utf8'), /(?:Base|Runner|Log|Upper|Key|Value)\.Person|\\u00/i)
      for (const line of output) assert.doesNotMatch(line, /(?:Log|Upper)\.Person|\\u00/i)
      assert.equal(JSON.parse(fs.readFileSync(path.join(outDir, 'qa-report.json'), 'utf8')).testUserEmail, '[REDACTED]')
      assert.equal(childProcess.exitCode, fatal ? 1 : 0)
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})


test('manifest capture and provenance identities refuse mutation before writing', () => {
  const s = require('./log-sanitizer.cjs')
  const visual = fs.readFileSync(path.join(__dirname, 'visual-baseline.cjs'), 'utf8')
  const context = { SCHEMA_VERSION: 1, buildMatrix: () => [], EXCLUDED_ROUTES: [] }
  vm.runInNewContext(visual.slice(visual.indexOf('function buildManifest('), visual.indexOf('/** Attach the known SHA')), context)
  const capture = {
    pageKey: 'account', auth: 'signed-in', width: 390, height: 844,
    requestedTheme: 'light', appliedTheme: 'light', themeMechanism: 'data-light',
    routeTemplate: '/account', requestedPath: '/account', finalPath: '/account',
    screenshot: 'baseline/account-390-light.png', screenshotKind: 'fullPage',
    png: { sha256: 'a'.repeat(64), bytes: 42, width: 390, height: 844 },
    identity: { nameDisplayed: true, matchesDemoViewer: true },
    stagingCommitSha: 'b'.repeat(40), commitShaSource: 'env',
    title: 'Ordinary account', detail: 'Ordinary note',
  }
  const manifest = JSON.parse(JSON.stringify(context.buildManifest({
    timestamp: '2026-12-09T01:40:00.000Z', stagingCommitSha: 'b'.repeat(40),
    commitShaSource: 'env', captures: [capture],
  })))
  let written
  const io = { writeFileSync: (file, value) => { written = value } }
  s.writeManifestFile('/synthetic', manifest, io)
  assert.deepEqual(JSON.parse(written), manifest)
  const email = 'Identity.Person@example.invalid'
  // png is an actual capture key; protect its full metadata as well as a string value.
  for (const [key, value] of Object.entries({
    ...Object.fromEntries(['pageKey', 'auth', 'width', 'height', 'requestedTheme', 'appliedTheme',
      'themeMechanism', 'routeTemplate', 'requestedPath', 'finalPath', 'screenshot',
      'screenshotKind', 'stagingCommitSha', 'commitShaSource'].map(key => [key, email])),
    expectedPaths: ['/account', email], png: email, identity: { source: email },
  })) {
    written = undefined
    assert.throws(() => s.writeManifestFile('/synthetic', { ...manifest, captures: [{ ...capture, [key]: value }] }, io), /QA manifest output refused/, key)
    assert.equal(written, undefined, key)
  }
  for (const png of [{ ...capture.png, sha256: email }, { ...capture.png, [email]: 1 }]) {
    written = undefined
    assert.throws(() => s.writeManifestFile('/synthetic', { ...manifest, captures: [{ ...capture, png }] }, io), /QA manifest output refused/)
    assert.equal(written, undefined)
  }
  for (const key of ['schemaVersion', 'timestamp', 'stagingCommitSha', 'commitShaSource', 'commitShaRequired', 'commitShaOk', 'screenshotKind']) {
    written = undefined
    assert.throws(() => s.writeManifestFile('/synthetic', { ...manifest, [key]: email }, io), /QA manifest output refused/, key)
    assert.equal(written, undefined, key)
  }
  s.writeManifestFile('/synthetic', { ...manifest, captures: [{ ...capture, title: email }] }, io)
  assert.deepEqual(JSON.parse(written).captures[0], { ...capture, title: '[REDACTED]' })
})


test('manifest capture png key refuses a synthetic email before writing', () => {
  let writes = 0
  assert.throws(() => require('./log-sanitizer.cjs').writeManifestFile('/synthetic', {
    captures: [{ png: 'Synthetic.Person@example.invalid', detail: 'Ordinary note' }],
  }, { writeFileSync() { writes++ } }), /QA manifest output refused/)
  assert.equal(writes, 0)
})
