'use strict'
// Read-only regression; no credentials, forms or external destinations.
const assert = require('node:assert/strict')
async function followRedirect(source, method, request = fetch) {
  const origin = new URL(source).origin
  let url = source
  const visited = new Set()
  for (let hop = 0; hop <= 10; hop++) {
    assert.ok(!visited.has(url), 'redirect loop')
    visited.add(url)
    const response = await request(url, {method, redirect: 'manual', signal: AbortSignal.timeout(45000)})
    if (response.status === 200) return {url, status: response.status}
    assert.ok([301, 302, 303, 307, 308].includes(response.status), 'redirect destination must return 200')
    const location = response.headers.get('location')
    assert.ok(location, 'redirect must include Location')
    url = new URL(location, url).href
    assert.equal(new URL(url).origin, origin, 'redirect must stay on staging')
  }
  assert.fail('redirect limit exceeded')
}
async function run(baseUrl = process.env.BASE_URL) {
  assert.equal(baseUrl, 'https://course-hub-private-preview.onrender.com')
  const source = baseUrl + '/courses/dmama-haya?ref=legacy-qa'
  for (const method of ['GET', 'HEAD']) {
    const response = await fetch(source, {method, redirect: 'manual', signal: AbortSignal.timeout(45000)})
    assert.equal(response.status, 308)
    const destination = new URL(response.headers.get('location'), source)
    assert.equal(destination.href, baseUrl + '/courses?ref=legacy-qa')
    const final = await followRedirect(destination.href, method)
    assert.equal(final.status, 200)
  }
  console.log(JSON.stringify({ok: true, checks: 4}))
}
module.exports = {run, followRedirect}
if (require.main === module) run().catch(error => {console.error(error.message); process.exitCode = 1})
