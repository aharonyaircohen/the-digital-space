import assert from 'node:assert/strict'
import test from 'node:test'
import { canonicalRedirect } from '../staging/canonical-redirect.ts'

const origin = 'https://gameofcreation.tech'
const production = {APP_ENV: 'production', SERVER_URL: origin}

function redirect(host, path, env = production, method = 'GET') {
  const request = new Request(origin + path, {method, headers: {host}})
  return canonicalRedirect(request.headers.get('host'), new URL(request.url), env)
}

test('legacy and www hosts redirect to the apex with path and query preserved', () => {
  for (const host of ['tdspace.onrender.com', 'www.gameofcreation.tech', 'WWW.GAMEOFCREATION.TECH:443']) {
    for (const method of ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE']) {
      const path = '/learn/42?ref=old&next=%2Flearn%2F42'
      const response = redirect(host, path, production, method)
      assert.equal(response.status, 308)
      assert.equal(response.headers.get('location'), origin + path)
    }
  }
  assert.equal(redirect('tdspace.onrender.com', '//other.example/path').headers.get('location'),
    origin + '//other.example/path')
  assert.equal(redirect('www.gameofcreation.tech', '/_next/static/chunk.js').status, 308)
})

test('webhook and health paths stay on the requested host', () => {
  for (const host of ['tdspace.onrender.com', 'www.gameofcreation.tech']) {
    assert.equal(redirect(host, '/api/webhooks/grow/test?ref=old', production, 'POST'), null)
    assert.equal(redirect(host, '/api/webhooks/enroll', production, 'POST'), null)
    assert.equal(redirect(host, '/api/health?probe=1', production, 'HEAD'), null)
    assert.equal(redirect(host, '/api/health/deep').status, 308)
    assert.equal(redirect(host, '/api/webhooks-other').status, 308)
  }
})

test('apex, unlisted hosts, staging, and production before the switch do not redirect', () => {
  assert.equal(redirect('gameofcreation.tech', '/login'), null)
  assert.equal(redirect('tdspace.onrender.com.example', '/login'), null)
  assert.equal(redirect('tdspace.onrender.com', '/login', {...production, APP_ENV: 'staging'}), null)
  assert.equal(redirect('tdspace.onrender.com', '/login', {...production, SERVER_URL: 'https://tdspace.onrender.com'}), null)
})
