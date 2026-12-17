import assert from 'node:assert/strict'
import test from 'node:test'
import {createRequire} from 'node:module'
const {followRedirect} = createRequire(import.meta.url)('../ops/qa/legacy-course-redirect.cjs')
const origin = 'https://course-hub-private-preview.onrender.com'
for (const method of ['GET', 'HEAD']) for (const location of ['/courses', origin + '/courses']) {
  test(`${method} follows relative and absolute redirects to final 200: ${location}`, async () => {
    const calls = []
    const result = await followRedirect(origin + '/courses/dmama-haya', method, async (url, options) => {
      calls.push([url, options.method])
      return calls.length === 1 ? new Response(null, {status: 308, headers: {location}}) : new Response(null, {status: 200})
    })
    assert.deepEqual(result, {url: origin + '/courses', status: 200})
    assert.deepEqual(calls, [[origin + '/courses/dmama-haya', method], [origin + '/courses', method]])
  })
}
test('redirect gate rejects missing location, loops, external redirects and failed final targets', async () => {
  for (const response of [new Response(null, {status: 404}), new Response(null, {status: 503}), new Response(null, {status: 308}), new Response(null, {status: 308, headers: {location: '/'}}), new Response(null, {status: 308, headers: {location: 'https://example.invalid/'}})]) {
    await assert.rejects(followRedirect(origin + '/', 'GET', async () => response))
  }
})
