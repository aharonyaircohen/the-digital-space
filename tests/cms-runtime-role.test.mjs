import test from 'node:test'
import assert from 'node:assert/strict'
import {assertRestrictedRuntime, UnsafeCmsRuntimeError} from '../cms/runtime-role.ts'

function setEnforcement(value) {
  if (value === undefined) delete process.env.ENFORCE_RESTRICTED_DB_ROLE
  else process.env.ENFORCE_RESTRICTED_DB_ROLE = value
}

test.beforeEach(t => {
  const previous = process.env.ENFORCE_RESTRICTED_DB_ROLE
  t.after(() => setEnforcement(previous))
})

const capabilities = ['elevated', 'owns_or_truncates', 'owns_functions', 'ddl', 'audit_write', 'byte_write', 'missing_guards']
const restricted = Object.fromEntries(capabilities.map(field => [field, false]))
const pool = row => ({query: async () => ({rows: [row]})})

for (const value of [undefined, '', 'false', 'TRUE', '1', ' true ', 'true\n']) {
  test(`owner role warns and succeeds when enforcement is ${JSON.stringify(value)}`, async t => {
    setEnforcement(value)
    const warn = t.mock.method(console, 'warn', () => {})
    await assertRestrictedRuntime(pool({...restricted, owns_or_truncates: true, ddl: true}))
    assert.equal(warn.mock.callCount(), 1)
    const [message] = warn.mock.calls[0].arguments
    assert.match(message, /WARNING.*managed owner or privileged/)
    assert.match(message, /continuing startup.*ENFORCE_RESTRICTED_DB_ROLE/)
    assert.match(message, /no-hard-delete and retained-archive enforcement remain active/)
    assert.equal(warn.mock.calls[0].arguments.length, 1, 'warning contains only static text')
  })
}

for (const value of [undefined, 'true']) {
  test(`restricted role succeeds silently in ${value === 'true' ? 'strict' : 'default'} mode`, async t => {
    setEnforcement(value)
    const warn = t.mock.method(console, 'warn', () => {})
    await assertRestrictedRuntime(pool(restricted))
    assert.equal(warn.mock.callCount(), 0)
  })
  test(`missing evidence and query errors still fail in ${value === 'true' ? 'strict' : 'default'} mode`, async t => {
    setEnforcement(value)
    const warn = t.mock.method(console, 'warn', () => {})
    await assert.rejects(assertRestrictedRuntime({query: async () => ({rows: []})}), UnsafeCmsRuntimeError)
    const failure = new Error('fixture query failure')
    await assert.rejects(assertRestrictedRuntime({query: async () => {throw failure}}), error => error === failure)
    assert.equal(warn.mock.callCount(), 0)
  })
}

for (const field of capabilities) {
  test(`strict mode rejects ${field} while default mode warns`, async t => {
    const warn = t.mock.method(console, 'warn', () => {})
    setEnforcement('true')
    await assert.rejects(assertRestrictedRuntime(pool({...restricted, [field]: true})), UnsafeCmsRuntimeError)
    assert.equal(warn.mock.callCount(), 0)
    setEnforcement(undefined)
    await assertRestrictedRuntime(pool({...restricted, [field]: true}))
    assert.equal(warn.mock.callCount(), 1)
  })
}
