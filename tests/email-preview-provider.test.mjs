// A stand-in for emails/provider.ts whose send() is a throwing spy. Registering the
// hook before importing the modules under test means every provider construction in
// their import graph uses the spy: no Brevo client is built and no network is touched.
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import test from 'node:test'

const sendCalls = []
globalThis.__previewSendCalls = sendCalls

const providerStub = `
export const emailProviderTimeoutMs = 15_000
const spyProvider = (name, dryRun) => ({
  name, dryRun,
  async send(email) {
    globalThis.__previewSendCalls.push(email)
    throw new Error('provider.send must never be called by a preview')
  },
})
export const logProvider = spyProvider('log', true)
export const brevoProvider = () => spyProvider('brevo', false)
export const emailProvider = () => logProvider
export const policyCheckedProvider = provider => provider
export const classifyNetworkError = () => ({ok: false, code: 'stub', outcome: 'unknown'})
`
const providerUrl = new URL('../emails/provider.ts', import.meta.url).href
registerHooks({
  load(specifier, context, nextLoad) {
    if (specifier === providerUrl) return {format: 'module', shortCircuit: true, source: providerStub}
    return nextLoad(specifier, context)
  },
})

const {logProvider, brevoProvider} = await import('../emails/provider.ts')
const {prepareCourseEmailPreviews} = await import('../emails/dry-run.ts')
const {emailEndpoints} = await import('../emails/endpoints.ts')
const {masaCourseSlug, masaCycle2Emails} = await import('../emails/masa-cycle2.ts')
const handler = emailEndpoints.find(endpoint => endpoint.path === '/email-course-preview' && endpoint.method === 'get').handler

function previewRequest(query) {
  const payload = {
    config: {serverURL: 'https://admin.test.invalid'},
    async findByID() { return null },
    async find() { return {docs: []} },
    async create() { assert.fail('a preview must not create rows') },
    async update() { assert.fail('a preview must not update rows') },
    async delete() { assert.fail('a preview must not delete rows') },
    db: {pool: {async query() { assert.fail('a preview must not write to the database') }}},
  }
  return {
    user: {id: '9', role: 'admin', email: 'admin@example.invalid', disabled: false},
    method: 'GET', url: `https://admin.test.invalid/admin/api/email-course-preview${query}`,
    headers: new Headers([['origin', 'https://admin.test.invalid']]), payload,
  }
}

test('preview renderer and endpoint never call provider.send with sending enabled and Brevo selected', async () => {
  // First show the installed spy is armed: both provider shapes throw when send is called.
  await assert.rejects(logProvider.send({}), /provider\.send must never be called/)
  await assert.rejects(brevoProvider().send({}), /provider\.send must never be called/)
  assert.equal(sendCalls.length, 2)
  sendCalls.length = 0

  const env = {
    EMAIL_SENDING_ENABLED: 'true', EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'synthetic-key',
    SERVER_URL: 'https://staging.invalid', EMAIL_LINK_SECRET: 'synthetic-link-secret-0123456789abcdef',
  }
  const rendered = prepareCourseEmailPreviews({
    origin: 'https://gameofcreation.tech', courseId: 1,
    courseTitle: 'מסע בנשימה', courseSlug: masaCourseSlug,
  }, env)
  assert.equal(rendered.status, 200)
  assert.equal(rendered.source, 'seed')
  assert.equal(rendered.previews.length, masaCycle2Emails.length)
  assert.deepEqual(sendCalls, [])

  const previous = Object.fromEntries(['EMAIL_SENDING_ENABLED', 'EMAIL_PROVIDER', 'BREVO_API_KEY']
    .map(name => [name, process.env[name]]))
  const originalFetch = globalThis.fetch
  const fetchCalls = []
  globalThis.fetch = async (...args) => {
    fetchCalls.push(args)
    throw new Error('a preview must never fetch')
  }
  try {
    process.env.EMAIL_SENDING_ENABLED = 'true'
    process.env.EMAIL_PROVIDER = 'brevo'
    process.env.BREVO_API_KEY = 'synthetic-key'
    const response = await handler(previewRequest(`?course=${masaCourseSlug}&origin=${encodeURIComponent('https://gameofcreation.tech')}`))
    assert.equal(response.status, 200)
    assert.equal((await response.json()).previews.length, masaCycle2Emails.length)
    assert.deepEqual(fetchCalls, [])
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    globalThis.fetch = originalFetch
  }
  assert.deepEqual(sendCalls, [], 'no provider.send call from either preview path')
})
