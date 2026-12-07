import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import test from 'node:test'
import { assertCaptureBootConfig, captureProvider, readCaptureConfig } from '../emails/capture.ts'
import { defaultSender, readEmailConfig } from '../emails/config.ts'
import { emailProvider } from '../emails/provider.ts'
import { testSendProvider } from '../emails/test-send.ts'
import { workEmails } from '../emails/worker.ts'
import { runWorker } from '../integrations/run-worker.ts'
import { register } from '../instrumentation.ts'

const secret = 'synthetic-link-secret-0123456789abcdef'
const fixedNow = new Date('2026-12-07T12:34:56.789Z')
const clock = () => fixedNow
const stamp = fixedNow.toISOString().replace(/\D/g, '')
const uuidPattern = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const captureEnv = (directory, extra = {}) => ({
  EMAIL_TRANSPORT: 'capture', APP_ENV: 'local', EMAIL_SENDING_ENABLED: 'false', EMAIL_CAPTURE_DIR: directory, ...extra,
})
const syntheticEmail = (idempotencyKey = 'capture-key-1', extra = {}) => ({
  subject: 'synthetic subject', html: '<p>synthetic html</p>', text: 'synthetic text',
  to: {email: 'capture-test@example.invalid', name: 'Synthetic'},
  unsubscribeUrl: 'http://127.0.0.1:8866/emails/unsubscribe',
  tags: ['email-test', 'course-3', 'welcome'], idempotencyKey, templateKey: 'welcome', ...extra,
})
const tempCaptureDir = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'capture-test-'))
  return {directory, cleanup: () => rm(directory, {recursive: true, force: true})}
}
const throwsWith = (env, message) => assert.throws(() => readEmailConfig(env), error => {
  assert.equal(error.message, message)
  assert.doesNotMatch(error.message, /synthetic-secret/)
  return true
})

test('unset or empty EMAIL_TRANSPORT leaves log and brevo config decisions exactly unchanged', () => {
  for (const value of [undefined, '']) {
    const env = value === undefined ? {} : {EMAIL_TRANSPORT: value}
    assert.deepEqual(readEmailConfig(env), {enabled: false, provider: 'log', allowlist: null})
    assert.equal('transport' in readEmailConfig(env), false)
    assert.equal('captureDir' in readEmailConfig(env), false)
    assert.equal(readCaptureConfig(env), undefined)
    assert.equal(emailProvider(readEmailConfig(env)).name, 'log')
    const live = readEmailConfig({EMAIL_SENDING_ENABLED: 'true', EMAIL_LINK_SECRET: secret, SERVER_URL: 'https://x.invalid/', ...env})
    assert.deepEqual(live, {enabled: true, provider: 'log', allowlist: null, linkSecret: secret, serverURL: 'https://x.invalid'})
    const brevo = readEmailConfig({EMAIL_SENDING_ENABLED: 'true', EMAIL_LINK_SECRET: secret, SERVER_URL: 'https://x.invalid',
      EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'synthetic-key', ...env})
    assert.deepEqual(brevo, {enabled: true, provider: 'brevo', allowlist: null, linkSecret: secret, serverURL: 'https://x.invalid',
      apiKey: 'synthetic-key', from: {email: defaultSender.email, name: defaultSender.name}, replyTo: defaultSender.replyTo})
    assert.equal(emailProvider(brevo, undefined, clock).name, 'brevo', 'an injected clock does not change normal decisions')
    assert.equal(emailProvider(brevo, undefined, clock).dryRun, false)
  }
})

test('unknown transport is a fixed secret-free error, including untrimmed values', () => {
  for (const value of ['brevo', 'log', 'CAPTURE', '1', '   ', ' capture ', '\tcapture\n']) {
    throwsWith({EMAIL_TRANSPORT: value, BREVO_API_KEY: 'synthetic-secret-value'}, 'EMAIL_TRANSPORT must be capture when set')
    assert.throws(() => assertCaptureBootConfig({EMAIL_TRANSPORT: value}), /EMAIL_TRANSPORT must be capture when set/)
    assert.throws(() => readCaptureConfig({EMAIL_TRANSPORT: value}), error => {
      assert.equal(error.message, 'EMAIL_TRANSPORT must be capture when set')
      assert.doesNotMatch(error.message, /synthetic-secret-value/)
      return true
    })
  }
})

test('capture refuses production, implicit production builds and an invalid APP_ENV even when sending is disabled', async () => {
  const {directory, cleanup} = await tempCaptureDir()
  try {
    throwsWith(captureEnv(directory, {APP_ENV: 'production'}), 'EMAIL_TRANSPORT=capture is not allowed in production')
    throwsWith(captureEnv(directory, {APP_ENV: 'production', NODE_ENV: 'production'}), 'EMAIL_TRANSPORT=capture is not allowed in production')
    // Local default mode is allowed when this is not a production build.
    assert.doesNotThrow(() => readEmailConfig(captureEnv(directory, {APP_ENV: undefined})))
    throwsWith(captureEnv(directory, {APP_ENV: undefined, NODE_ENV: 'production'}),
      'EMAIL_TRANSPORT=capture requires an explicit APP_ENV=local or APP_ENV=staging when NODE_ENV=production')
    throwsWith(captureEnv(directory, {APP_ENV: undefined, NODE_ENV: 'production', PAYLOAD_RENDER_STAGING: '1'}),
      'EMAIL_TRANSPORT=capture requires an explicit APP_ENV=local or APP_ENV=staging when NODE_ENV=production')
    assert.throws(() => readEmailConfig(captureEnv(directory, {APP_ENV: 'synthetic-bad-value'})), error => {
      assert.equal(error.message, 'APP_ENV must be local, staging, or production')
      assert.doesNotMatch(error.message, /synthetic-bad-value/)
      return true
    })
    for (const appEnv of ['local', 'staging']) {
      const allowed = readEmailConfig(captureEnv(directory, {APP_ENV: appEnv, NODE_ENV: 'production'}))
      assert.equal(allowed.transport, 'capture')
      assert.equal(allowed.enabled, false, 'explicit local/staging capture stays disabled until enabled')
    }
  } finally {
    await cleanup()
  }
})

test('capture refuses a Brevo provider, any Brevo key and a missing or relative directory', async () => {
  const {directory, cleanup} = await tempCaptureDir()
  try {
    throwsWith(captureEnv(directory, {EMAIL_PROVIDER: 'brevo'}), 'EMAIL_PROVIDER=brevo is not allowed with EMAIL_TRANSPORT=capture')
    throwsWith(captureEnv(directory, {BREVO_API_KEY: 'synthetic-secret-value'}), 'BREVO_API_KEY must be empty with EMAIL_TRANSPORT=capture')
    throwsWith(captureEnv(directory, {BREVO_API_KEY: '   '}), 'BREVO_API_KEY must be empty with EMAIL_TRANSPORT=capture')
    for (const value of [undefined, '', '   ', './capture', 'relative/path', '~/capture']) {
      throwsWith(captureEnv(directory, {EMAIL_CAPTURE_DIR: value}), 'EMAIL_CAPTURE_DIR must be an absolute path with EMAIL_TRANSPORT=capture')
    }
  } finally {
    await cleanup()
  }
})

test('capture config works with http links, still requires EMAIL_LINK_SECRET when enabled, and disabled sends nothing', async () => {
  const {directory, cleanup} = await tempCaptureDir()
  try {
    const disabled = readEmailConfig(captureEnv(directory))
    assert.deepEqual(disabled, {enabled: false, provider: 'log', allowlist: null, transport: 'capture', captureDir: directory})
    assert.equal(emailProvider(disabled).name, 'capture')
    assert.equal(emailProvider(disabled).dryRun, false)
    const sends = []
    const spy = {name: 'spy', dryRun: false, async send(email) { sends.push(email); return {ok: true, messageId: 'x'} }}
    const pool = {async query() { assert.fail('a disabled worker must not touch the outbox') }}
    const summary = await workEmails(pool, disabled, spy, fixedNow, clock)
    assert.equal(summary.disabled, true)
    assert.deepEqual(sends, [])
    assert.throws(() => readEmailConfig(captureEnv(directory, {EMAIL_SENDING_ENABLED: 'true', SERVER_URL: 'http://127.0.0.1:8866'})), /EMAIL_LINK_SECRET/)
    const live = readEmailConfig(captureEnv(directory, {EMAIL_SENDING_ENABLED: 'true', EMAIL_LINK_SECRET: secret,
      SERVER_URL: 'http://127.0.0.1:8866/'}))
    assert.equal(live.serverURL, 'http://127.0.0.1:8866')
    assert.equal(live.transport, 'capture')
    assert.equal(emailProvider(live).name, 'capture')
    assert.equal((await readdir(directory)).length, 0, 'reading config never writes a capture')
  } finally {
    await cleanup()
  }
})

test('captureProvider writes one secure JSON file with clock time and no network or logging', async () => {
  const {directory, cleanup} = await tempCaptureDir()
  try {
    const provider = captureProvider({directory}, clock)
    const originalFetch = globalThis.fetch
    const originalConsole = Object.fromEntries(['log', 'error', 'warn', 'info'].map(name => [name, console[name]]))
    const calls = []
    globalThis.fetch = () => { calls.push('fetch'); throw new Error('capture must never fetch') }
    for (const name of Object.keys(originalConsole)) console[name] = (...args) => { calls.push(name); return args }
    let result
    try {
      result = await provider.send(syntheticEmail())
    } finally {
      globalThis.fetch = originalFetch
      for (const [name, value] of Object.entries(originalConsole)) console[name] = value
    }
    assert.deepEqual(result, {ok: true, messageId: 'capture:capture-key-1'})
    assert.deepEqual(calls, [])
    const files = await readdir(directory)
    assert.equal(files.length, 1)
    assert.match(files[0], new RegExp(`^${stamp}-capture-key-1-${uuidPattern}\\.json$`))
    const payload = JSON.parse(await readFile(join(directory, files[0]), 'utf8'))
    assert.deepEqual(payload, {
      capturedAt: fixedNow.toISOString(), idempotencyKey: 'capture-key-1', to: {email: 'capture-test@example.invalid', name: 'Synthetic'},
      subject: 'synthetic subject', html: '<p>synthetic html</p>', text: 'synthetic text',
      unsubscribeUrl: 'http://127.0.0.1:8866/emails/unsubscribe', tags: ['email-test', 'course-3', 'welcome'], templateKey: 'welcome',
    })
    assert.equal((await stat(directory)).mode & 0o777, 0o700)
    assert.equal((await stat(join(directory, files[0]))).mode & 0o777, 0o600)
  } finally {
    await cleanup()
  }
})

test('sequential sends with the same timestamp and key keep separate captures with distinct content', async () => {
  const {directory, cleanup} = await tempCaptureDir()
  try {
    const provider = captureProvider({directory}, clock)
    const key = '../../synthetic key/☃'
    const safeKey = key.replace(/[^A-Za-z0-9_-]/g, '-')
    const first = await provider.send(syntheticEmail(key, {subject: 'synthetic first subject'}))
    const second = await provider.send(syntheticEmail(key, {subject: 'synthetic second subject'}))
    assert.deepEqual(first, {ok: true, messageId: `capture:${key}`})
    assert.deepEqual(second, {ok: true, messageId: `capture:${key}`})
    const files = (await readdir(directory)).sort()
    assert.equal(files.length, 2)
    assert.notEqual(files[0], files[1], 'the same key in the same millisecond must not overwrite a capture')
    const subjects = []
    for (const name of files) {
      assert.match(name, new RegExp(`^${stamp}-${safeKey}-${uuidPattern}\\.json$`))
      assert.doesNotMatch(name, /\.\./)
      assert.equal(join(directory, name).startsWith(directory + sep), true)
      const payload = JSON.parse(await readFile(join(directory, name), 'utf8'))
      assert.equal(payload.idempotencyKey, key)
      subjects.push(payload.subject)
    }
    assert.deepEqual(subjects.sort(), ['synthetic first subject', 'synthetic second subject'])
  } finally {
    await cleanup()
  }
})

test('concurrent sends with the same timestamp and key keep separate captures with distinct content', async () => {
  const {directory, cleanup} = await tempCaptureDir()
  try {
    const provider = captureProvider({directory}, clock)
    const key = 'concurrent-key'
    const results = await Promise.all([
      provider.send(syntheticEmail(key, {subject: 'synthetic concurrent A'})),
      provider.send(syntheticEmail(key, {subject: 'synthetic concurrent B'})),
    ])
    assert.deepEqual(results, [
      {ok: true, messageId: `capture:${key}`}, {ok: true, messageId: `capture:${key}`},
    ])
    const files = (await readdir(directory)).sort()
    assert.equal(files.length, 2)
    assert.notEqual(files[0], files[1])
    const payloads = files.map(name => JSON.parse(readFileSync(join(directory, name), 'utf8')))
    assert.deepEqual(payloads.map(payload => payload.subject).sort(), ['synthetic concurrent A', 'synthetic concurrent B'])
    assert.equal(payloads.every(payload => payload.idempotencyKey === key), true)
  } finally {
    await cleanup()
  }
})

test('capture tightens an existing capture directory with loose permissions to 0700', async () => {
  const {directory, cleanup} = await tempCaptureDir()
  try {
    const nested = join(directory, 'nested')
    const provider = captureProvider({directory: nested}, clock)
    assert.deepEqual(await provider.send(syntheticEmail()), {ok: true, messageId: 'capture:capture-key-1'})
    assert.equal((await stat(nested)).mode & 0o777, 0o700, 'a newly created capture directory is private')
    await chmod(nested, 0o755)
    assert.deepEqual(await provider.send(syntheticEmail('capture-key-2')), {ok: true, messageId: 'capture:capture-key-2'})
    assert.equal((await stat(nested)).mode & 0o777, 0o700, 'an existing loose capture directory is tightened')
  } finally {
    await cleanup()
  }
})

test('capture write failures return a fixed retry result without paths or content', async () => {
  const {directory, cleanup} = await tempCaptureDir()
  try {
    const filePath = join(directory, 'synthetic-file')
    await writeFile(filePath, 'synthetic')
    assert.deepEqual(await captureProvider({directory: filePath}, clock).send(syntheticEmail()),
      {ok: false, code: 'capture_write_failed', outcome: 'retry'})
    assert.deepEqual(await readdir(directory), ['synthetic-file'])
    const source = readFileSync(new URL('../emails/capture.ts', import.meta.url), 'utf8')
    assert.match(source, /open\([^)]*'wx'/)
    assert.match(source, /await rename\(tempPath, finalPath\)/)
    assert.match(source, /if \(tempPath\) await unlink\(tempPath\)/)
    assert.match(source, /mode: 0o700/)
    assert.match(source, /0o600/)
    assert.doesNotMatch(source, /\bfetch\s*\(|console\./)
  } finally {
    await cleanup()
  }
})

test('boot assertion validates capture and unknown transport, and register is a no-op when unset', async () => {
  assert.doesNotThrow(() => assertCaptureBootConfig({}))
  assert.doesNotThrow(() => assertCaptureBootConfig({EMAIL_TRANSPORT: ''}))
  for (const value of ['   ', ' capture ', 'bogus']) {
    assert.throws(() => assertCaptureBootConfig({EMAIL_TRANSPORT: value}), /EMAIL_TRANSPORT must be capture when set/)
  }
  assert.throws(() => assertCaptureBootConfig({EMAIL_TRANSPORT: 'capture', APP_ENV: 'production'}), /not allowed in production/)
  assert.throws(() => assertCaptureBootConfig({EMAIL_TRANSPORT: 'capture', APP_ENV: undefined, NODE_ENV: 'production'}), /explicit APP_ENV/)
  assert.doesNotThrow(() => assertCaptureBootConfig({EMAIL_TRANSPORT: 'capture', APP_ENV: 'staging',
    NODE_ENV: 'production', EMAIL_CAPTURE_DIR: '/tmp/synthetic-capture'}))

  const names = ['NEXT_RUNTIME', 'SENTRY_DSN', 'APP_ENV', 'NODE_ENV', 'EMAIL_TRANSPORT', 'EMAIL_CAPTURE_DIR',
    'EMAIL_SENDING_ENABLED', 'EMAIL_PROVIDER', 'BREVO_API_KEY']
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]))
  const setEnv = values => {
    for (const [name, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
  try {
    setEnv({NEXT_RUNTIME: 'nodejs', SENTRY_DSN: undefined, APP_ENV: undefined, NODE_ENV: undefined,
      EMAIL_TRANSPORT: undefined, EMAIL_CAPTURE_DIR: undefined, EMAIL_SENDING_ENABLED: undefined,
      EMAIL_PROVIDER: undefined, BREVO_API_KEY: undefined})
    await assert.doesNotReject(register(), 'unset transport is a true no-op')
    setEnv({EMAIL_TRANSPORT: '', EMAIL_SENDING_ENABLED: 'bogus'})
    await assert.doesNotReject(register(), 'boot does not read the ordinary email config for empty transport')
    setEnv({EMAIL_TRANSPORT: '   ', EMAIL_SENDING_ENABLED: undefined})
    await assert.rejects(register(), /EMAIL_TRANSPORT must be capture when set/)
    setEnv({EMAIL_TRANSPORT: ' capture '})
    await assert.rejects(register(), /EMAIL_TRANSPORT must be capture when set/)
    setEnv({EMAIL_TRANSPORT: 'capture', APP_ENV: 'production'})
    await assert.rejects(register(), /not allowed in production/)
    setEnv({APP_ENV: 'staging', EMAIL_CAPTURE_DIR: '/tmp/synthetic-capture'})
    await register()
    setEnv({EMAIL_TRANSPORT: 'bogus'})
    await assert.rejects(register(), /EMAIL_TRANSPORT must be capture when set/)
    setEnv({NEXT_RUNTIME: 'edge', EMAIL_TRANSPORT: 'bogus'})
    await assert.doesNotReject(register(), 'the hook is nodejs-only')
  } finally {
    setEnv(previous)
  }
})

test('worker keeps legacy config errors after outbox; capture errors fail before readers and outbox', async () => {
  const makePool = () => {
    const queries = []
    let ends = 0
    const client = {async query(sql) { queries.push(sql); return {rows: []} }, release() {}}
    const pool = {
      queries, get ends() { return ends },
      async connect() { return client },
      async query(sql) { queries.push(sql); return {rows: []} },
      async end() { ends++ },
    }
    return pool
  }
  const error = new Error('synthetic invalid email config')
  const checkError = thrown => {
    assert.equal(thrown.code, 'CONFIG_INVALID')
    assert.equal(thrown.step, 'config')
    assert.equal(thrown.cause.message, 'synthetic invalid email config')
    return true
  }

  const legacyPool = makePool()
  const readerCalls = []
  const legacyReaders = {
    integrations() { readerCalls.push('integrations'); return {} },
    grow() { readerCalls.push('grow'); return {} },
  }
  await assert.rejects(runWorker(legacyPool, error, undefined, legacyReaders), checkError)
  assert.deepEqual(readerCalls, ['integrations', 'grow'])
  assert.equal(legacyPool.queries.some(sql => /FROM domain_events/.test(sql)), true,
    'ordinary config errors are still reported after the outbox runs')
  assert.match(legacyPool.queries.at(-1), /INSERT INTO email_job_heartbeats/)
  assert.equal(legacyPool.ends, 1)

  const earlyPool = makePool()
  const earlyReaders = {
    integrations() { assert.fail('a capture config error must not reach the integrations reader') },
    grow() { assert.fail('a capture config error must not reach the Grow reader') },
  }
  await assert.rejects(runWorker(earlyPool, error, undefined, earlyReaders, undefined, true), checkError)
  assert.deepEqual(earlyPool.queries.length, 1)
  assert.match(earlyPool.queries[0], /INSERT INTO email_job_heartbeats/, 'CONFIG_INVALID heartbeat persists')
  assert.equal(earlyPool.ends, 1)
  const source = readFileSync(new URL('../integrations/run-worker.ts', import.meta.url), 'utf8')
  assert.match(source, /emailProvider\(email, undefined, clock\)/)
  assert.match(source, /workEmails\(pool, email, provider, new Date\(\), clock, \{summary\}\)/)
})

test('emailProvider passes an injected request and clock through without changing normal decisions', async () => {
  const requests = []
  const spy = async () => { requests.push('called'); return {ok: true, json: async () => ({messageId: 'synthetic'})} }
  assert.equal(emailProvider(readEmailConfig({}), spy, clock).name, 'log')
  assert.deepEqual(requests, [])
  const brevo = readEmailConfig({EMAIL_SENDING_ENABLED: 'true', EMAIL_LINK_SECRET: secret,
    SERVER_URL: 'https://x.invalid', EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'synthetic-key'})
  assert.deepEqual(await emailProvider(brevo, spy, clock).send(syntheticEmail()), {ok: true, messageId: 'synthetic'})
  assert.equal(requests.length, 1, 'the injected request spy is the one emailProvider uses')
  const {directory, cleanup} = await tempCaptureDir()
  try {
    const captured = emailProvider(readEmailConfig(captureEnv(directory)), spy, clock)
    assert.equal(captured.name, 'capture')
    assert.deepEqual(await captured.send(syntheticEmail()), {ok: true, messageId: 'capture:capture-key-1'})
    assert.equal(requests.length, 1, 'capture never uses the request spy')
    const files = await readdir(directory)
    assert.equal(JSON.parse(await readFile(join(directory, files[0]), 'utf8')).capturedAt, fixedNow.toISOString())
  } finally {
    await cleanup()
  }
})

test('test-send capture is selected only for capture and uses the injected clock', async () => {
  assert.equal(testSendProvider({}).name, 'log')
  assert.equal(testSendProvider({EMAIL_TRANSPORT: '', EMAIL_PROVIDER: 'log'}).name, 'log')
  const {directory, cleanup} = await tempCaptureDir()
  try {
    const provider = testSendProvider(captureEnv(directory), undefined, clock)
    assert.equal(provider.name, 'capture')
    assert.equal(provider.dryRun, false)
    assert.deepEqual(await provider.send(syntheticEmail()), {ok: true, messageId: 'capture:capture-key-1'})
    const files = await readdir(directory)
    assert.equal(files.length, 1)
    assert.equal(JSON.parse(await readFile(join(directory, files[0]), 'utf8')).capturedAt, fixedNow.toISOString())
  } finally {
    await cleanup()
  }
})
