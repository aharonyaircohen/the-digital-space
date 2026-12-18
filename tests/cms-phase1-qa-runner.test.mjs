import {createRequire} from 'node:module'
import {test} from 'node:test'
import assert from 'node:assert/strict'
const {validateManifest, guardedRoute} = createRequire(import.meta.url)('../ops/qa/cms-phase1-staging.cjs')
const fixture = () => ({origin: 'http://127.0.0.1:8899', cases: [{key: 'archived-page', role: 'public', path: '/cms-disposable-archive', status: 404}]})
test('lifecycle browser QA allows bounded read-only synthetic acceptance manifests', () => {
  assert.equal(validateManifest(fixture()), 'http://127.0.0.1:8899')
})
test('lifecycle browser QA refuses production, credentials, protected fixtures, cross-origin and missing sessions', () => {
  for (const origin of ['https://gameofcreation.tech', 'https://course-hub-private-preview.onrender.com.evil.test', 'http://secret@127.0.0.1:8899']) {
    assert.throws(() => validateManifest({...fixture(), origin}))
  }
  for (const target of ['/learn/17530', '/learn/%31', '/admin/api/users/4', '/admin/collections/users/4', '/api/users/%34', '/courses/2/consent', '//evil.test/page']) {
    const manifest = fixture(); manifest.cases[0].path = target
    assert.throws(() => validateManifest(manifest))
  }
  const manifest = fixture(); manifest.cases[0].role = 'admin'
  assert.throws(() => validateManifest(manifest))
  assert.throws(() => validateManifest({...fixture(), cases: []}))
})

test('lifecycle network guard rejects redirects before the browser follows them', async () => {
  for (const location of ['https://gameofcreation.tech', '/learn/17530', '/admin/api/users/4']) {
    const calls = []
    const route = {
      request: () => ({url: () => 'http://127.0.0.1:8899/fixture', method: () => 'GET'}),
      fetch: async options => {assert.equal(options.maxRedirects, 0); calls.push('fetch'); return {status: () => 302, headers: () => ({location})}},
      abort: async () => calls.push('abort'), fulfill: async () => calls.push('fulfill'),
    }
    await guardedRoute(route, 'http://127.0.0.1:8899')
    assert.deepEqual(calls, ['fetch', 'abort'])
  }
})
test('lifecycle network guard refuses protected browser data requests and mutations before fetch', async () => {
  for (const [pathname, method] of [['/admin/api/users/4', 'GET'], ['/admin/collections/users/%34', 'GET'], ['/learn/17532', 'GET'], ['/fixture', 'POST']]) {
    const calls = []
    await guardedRoute({request: () => ({url: () => 'http://127.0.0.1:8899' + pathname, method: () => method}),
      abort: async () => calls.push('abort'), fetch: async () => calls.push('fetch')}, 'http://127.0.0.1:8899')
    assert.deepEqual(calls, ['abort'])
  }
})
