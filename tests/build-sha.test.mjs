import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {resolveBuildSha} from '../ops/build-sha.ts'

const sha = 'a' + '1'.repeat(39)
test('build identity prefers Render and accepts only full commit IDs', () => {
  assert.equal(resolveBuildSha({RENDER_GIT_COMMIT: sha.toUpperCase()}, () => {throw Error('must not read git')}), sha)
  for (const value of [undefined, '', 'shortsha', 'secret-value', sha + '\n']) {
    assert.equal(resolveBuildSha({RENDER_GIT_COMMIT: value}, () => sha), sha)
  }
  assert.throws(() => resolveBuildSha({}, () => 'invalid'), /full git commit SHA/)
  assert.throws(() => resolveBuildSha({}, () => {throw Error('no git')}), /no git/)
})
test('Next emits the same full SHA in its universal response header and page environment', async () => {
  const {default: config} = await import('../next.config.mjs')
  const rules = await config.headers()
  const rule = rules.find(r => r.source === '/:path*')
  assert.ok(rule)
  assert.match(config.env.NEXT_PUBLIC_BUILD_SHA, /^[a-f0-9]{40}$/)
  assert.equal(rule.headers.find(h => h.key === 'X-Build-Sha').value, config.env.NEXT_PUBLIC_BUILD_SHA)
  // Every independent document must retain the shared marker, including error paths.
  for (const file of ['(landing)/layout.tsx', '(learner)/layout.tsx', 'global-not-found.tsx', 'global-error.tsx']) {
    assert.match(readFileSync(new URL('../app/' + file, import.meta.url), 'utf8'), /<BuildShaMeta\s*\/>/)
  }
  assert.match(readFileSync(new URL('../app/(payload)/layout.tsx', import.meta.url), 'utf8'), /'build-sha': process\.env\.NEXT_PUBLIC_BUILD_SHA/)
})


test('standalone HTML pages include the same build marker without changing response status', async () => {
  const {default: config} = await import('../next.config.mjs')
  const view = await import('../app/emails/unsubscribe/view.ts')
  const previous = process.env.NEXT_PUBLIC_BUILD_SHA
  process.env.NEXT_PUBLIC_BUILD_SHA = config.env.NEXT_PUBLIC_BUILD_SHA
  try {
    for (const [name, status] of [['invalidResponse',400],['confirmResponse',200],['successResponse',200],['alreadyResponse',200],['errorResponse',503]]) {
      const response = view[name]('/emails/unsubscribe')
      assert.equal(response.status,status)
      assert.ok((await response.text()).includes(`<meta name="build-sha" content="${config.env.NEXT_PUBLIC_BUILD_SHA}">`))
    }
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_BUILD_SHA
    else process.env.NEXT_PUBLIC_BUILD_SHA = previous
  }
})
