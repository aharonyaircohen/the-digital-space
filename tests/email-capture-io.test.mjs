// Stubs node:fs/promises for this test process, so the write sequence and cleanup can be
// asserted without touching the real filesystem. Node runs each test file in its own process.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

const fsStub = `
const log = (...args) => { globalThis.__captureIoCalls.push(args) }
export const mkdir = async (...args) => { log('mkdir', ...args) }
export const stat = async () => ({isDirectory: () => true, mode: 0o755})
export const chmod = async (...args) => { log('chmod', ...args) }
export const open = async (path, flags, mode) => {
  log('open', path, flags, mode)
  return {
    async writeFile(contents, encoding) { log('writeFile', contents, encoding) },
    async close() { log('close', path) },
  }
}
export const rename = async (from, to) => {
  log('rename', from, to)
  if (globalThis.__captureIoFailRename) throw new Error('synthetic rename failure')
}
export const unlink = async path => { log('unlink', path) }
`
registerHooks({
  load(specifier, context, nextLoad) {
    if (specifier === 'node:fs/promises') {
      return { format: 'module', shortCircuit: true, source: fsStub }
    }
    return nextLoad(specifier, context)
  },
})

const { captureProvider } = await import('../emails/capture.ts')
const now = new Date('2026-12-07T12:34:56.789Z')
const directory = '/tmp/synthetic-capture'
const email = {
  subject: 'synthetic subject', html: '<p>synthetic html</p>', text: 'synthetic text',
  to: {email: 'capture-test@example.invalid', name: 'Synthetic'},
  unsubscribeUrl: 'http://127.0.0.1:8866/emails/unsubscribe',
  tags: ['email-test'], idempotencyKey: 'capture-key-1', templateKey: 'welcome',
}
const provider = () => captureProvider({directory}, () => now)
const callsAt = name => globalThis.__captureIoCalls.filter(call => call[0] === name)
const callIndex = (name, match = () => true) => globalThis.__captureIoCalls.findIndex(call => call[0] === name && match(call))
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

test('capture creates a 0700 directory, writes an exclusive 0600 temp file and renames in place', async () => {
  globalThis.__captureIoCalls = []
  globalThis.__captureIoFailRename = false
  assert.deepEqual(await provider().send(email), {ok: true, messageId: 'capture:capture-key-1'})
  assert.deepEqual(callsAt('mkdir')[0], ['mkdir', directory, {recursive: true, mode: 0o700}])
  const opened = callsAt('open')[0]
  assert.equal(opened[2], 'wx', 'the temporary file must be created exclusively')
  assert.equal(opened[3], 0o600)
  assert.match(opened[1], new RegExp(`^${directory}/\\.\\d{17}-capture-key-1-${uuid}\\.tmp$`))
  assert.equal(callsAt('writeFile')[0][1], JSON.stringify({
    capturedAt: now.toISOString(), idempotencyKey: 'capture-key-1', to: email.to,
    subject: email.subject, html: email.html, text: email.text, unsubscribeUrl: email.unsubscribeUrl,
    tags: email.tags, templateKey: 'welcome',
  }) + '\n')
  assert.equal(callsAt('writeFile')[0][2], 'utf8')
  assert.deepEqual(callsAt('chmod').some(call => call[1] === directory && call[2] === 0o700), true)
  assert.deepEqual(callsAt('chmod').some(call => call[1] === opened[1] && call[2] === 0o600), true)
  const renamed = callsAt('rename')[0]
  assert.equal(renamed[1], opened[1])
  assert.match(renamed[2], new RegExp(`^${directory}/\\d{17}-capture-key-1-${uuid}\\.json$`))
  const writeIndex = callIndex('writeFile')
  const closeIndex = callIndex('close')
  const tempChmodIndex = callIndex('chmod', call => call[1] === opened[1] && call[2] === 0o600)
  const dirChmodIndex = callIndex('chmod', call => call[1] === directory && call[2] === 0o700)
  const renameIndex = callIndex('rename')
  assert.ok(writeIndex > -1 && closeIndex > writeIndex && tempChmodIndex > closeIndex && renameIndex > tempChmodIndex,
    'the temp file is written, closed and chmodded before the atomic rename')
  assert.ok(dirChmodIndex > -1 && dirChmodIndex < renameIndex, 'the directory is secured before the rename')
  assert.deepEqual(callsAt('unlink'), [], 'a successful rename leaves no temporary file behind')
})

test('a failed rename returns a fixed retry result and unlinks only the temp file it created', async () => {
  globalThis.__captureIoCalls = []
  globalThis.__captureIoFailRename = true
  assert.deepEqual(await provider().send(email), {ok: false, code: 'capture_write_failed', outcome: 'retry'})
  const opened = callsAt('open')[0][1]
  assert.deepEqual(callsAt('unlink'), [['unlink', opened]])
  assert.equal(callsAt('unlink').every(call => call[1] === opened), true, 'only the created temp file is unlinked')
  assert.equal(callIndex('unlink') > callIndex('rename'), true, 'cleanup happens after the failed rename')
  assert.match(callsAt('rename')[0][2], new RegExp(`^${directory}/\\d{17}-capture-key-1-${uuid}\\.json$`))
})
