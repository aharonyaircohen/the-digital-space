'use strict'
// Read-only regression; no credentials, forms or external destinations.
const assert = require('node:assert/strict')
async function run(baseUrl = process.env.BASE_URL) {
  assert.equal(baseUrl, 'https://course-hub-private-preview.onrender.com')
  const source = baseUrl + '/courses/dmama-haya?ref=legacy-qa'
  for (const method of ['GET', 'HEAD']) {
    const response = await fetch(source, {method, redirect: 'manual', signal: AbortSignal.timeout(45000)})
    assert.equal(response.status, 308)
    assert.equal(response.headers.get('location'), baseUrl + '/courses/masa-banishima?ref=legacy-qa')
  }
  const destination = await fetch(baseUrl + '/courses/masa-banishima', {signal: AbortSignal.timeout(45000)})
  assert.equal(destination.status, 200)
  console.log(JSON.stringify({ok: true, checks: 3}))
}
module.exports = {run}
if (require.main === module) run().catch(error => {console.error(error.message); process.exitCode = 1})
