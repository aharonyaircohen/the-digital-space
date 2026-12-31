'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {comparePair, contrastFailures, learnerIdentity, allowRequest, PAGES} = require('./content-theme.cjs')
const light = [{key: 'article-0', background: 'white', color: 'black'}]
test('every key page includes the real text lesson', () => {
  assert.deepEqual(PAGES.map(p => p.route), ['/learn/4', '/learn/4', '/learn', '/login', '/account'])
})
test('theme regression rejects either unchanged content color independently', () => {
  assert.deepEqual(comparePair(light, [{key: 'article-0', background: 'black', color: 'white'}]), [])
  assert.match(comparePair(light, light).join(), /background-unchanged.*text-unchanged/u)
  assert.match(comparePair(light, [{...light[0], color: 'white'}]).join(), /background-unchanged/u)
  assert.match(comparePair(light, [{...light[0], background: 'black'}]).join(), /text-unchanged/u)
  assert.ok(comparePair([], []).length)
  assert.ok(comparePair(light, undefined).length)
  assert.ok(comparePair(light, [{...light[0], key: 'wrong'}]).length)
})
test('dark contrast fails regardless of axe severity and reports incomplete separately', () => {
  const rule = {id: 'color-contrast', impact: 'minor', nodes: [{target: ['article p']}]}
  assert.equal(contrastFailures({violations: [rule], incomplete: []}).length, 1)
  assert.deepEqual(contrastFailures({violations: [], incomplete: [rule]}), [])
  assert.deepEqual(contrastFailures({violations: [], incomplete: []}), [])
  assert.equal(contrastFailures({}).length, 1)
})

test('identity pins the enabled synthetic learner6, with no silent fallback', () => {
  const user = {id: 6, role: 'learner', testUser: true, disabled: false}
  assert.equal(learnerIdentity(user), true)
  for (const invalid of [null, {...user, id: 4}, {...user, id: 2}, {...user, role: 'admin'}, {...user, testUser: false}, {...user, disabled: true}, {...user, disabled: undefined}]) assert.ok(!learnerIdentity(invalid))
})
test('network policy denies all writes and forbids protected-course navigation', () => {
  const request = {url: 'https://course-hub-private-preview.onrender.com/api/progress-action', method: 'POST', pageKey: 'lesson', body: {courseId: 4, lessonId: 10, action: 'view'}}
  assert.equal(allowRequest(request), false)
  for (const invalid of [
    {...request, method: 'DELETE'}, {...request, pageKey: 'account'},
    {...request, body: {...request.body, action: 'complete'}},
    {...request, body: {...request.body, courseId: 1}},
    {...request, body: {...request.body, extra: true}},
    {...request, url: 'https://gameofcreation.tech/api/progress-action'},
    {...request, url: 'https://course-hub-private-preview.onrender.com/account/name'},
  ]) assert.equal(allowRequest(invalid), false)
  for (const id of [1, 2, 3, 17530, 17532]) assert.equal(allowRequest({...request, method: 'GET', url: `https://course-hub-private-preview.onrender.com/learn/${id}`}), false)
  assert.equal(allowRequest({...request, method: 'GET', url: 'https://course-hub-private-preview.onrender.com/learn/4/10'}), true)
})

test('runner refuses foreign origin before contexts and rejects wrong learner before pages', async () => {
  const {runContentTheme} = require('./content-theme.cjs')
  const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'content-theme-'))
  let contexts = 0, pages = 0, closed = 0
  const browser = {async newContext() {
    contexts++
    return {
      async addCookies() {}, async addInitScript() {}, async route() {},
      request: {
        async post() {return {status: () => 200}},
        async get() {return {status: () => 200, json: async () => ({user: {id: 4, role: 'learner', testUser: true, disabled: false}})}},
      },
      async newPage() {pages++; throw Error('signed-out-double')},
      async close() {closed++},
    }
  }}
  await assert.rejects(runContentTheme({browser, outDir, baseUrl: 'https://gameofcreation.tech'}), /staging-only/u)
  assert.equal(contexts, 0)
  const result = await runContentTheme({browser, outDir, email: 'synthetic@example.invalid', password: 'synthetic'})
  assert.equal(result.result, 'FAIL')
  assert.equal(result.failures.filter(f => f.detail === 'learner6-required').length, 16)
  assert.equal(pages, 4, 'only the four signed-out login cells may create pages')
  assert.equal(closed, 20)
})


test('actual content-theme loop reuses fresh learner and performs zero native logins', async () => {
  const f = require('../../tests/fixtures/runner-session.cjs').fixture({appFetch: async () => Response.json({user: {id: 20, email: 'fresh@example.invalid', role: 'learner', disabled: false}})})
  f.session.adoptEnrollmentLearner({id: 20, email: 'fresh@example.invalid', cookie: {name: '__Host-tds-google-session', value: 'X'.repeat(43)}})
  let imports = 0, logins = 0
  const browser = {async newContext() {
    const ctx = f.context()
    return {...ctx, async addInitScript() {}, async route() {}, async close() {},
      request: {
        async post() {assert.ok((await ctx.cookies()).some(c => c.name === '__Host-staging-gate')); logins++; return {status: () => 200}},
        async get() {return {status: () => 200, json: async () => ({user: {id: 4}})}},
      }, async newPage() {throw Error('fixture-capture-unavailable')},
    }
  }}
  const runnerSession = {...f.session, async attachGate(ctx) {imports++; await f.session.attachGate(ctx)}}
  const outDir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 't98-content-shared-'))
  await require('./content-theme.cjs').runContentTheme({browser, outDir, email: 'learner@example.invalid', password: 'fixture-only', runnerSession})
  assert.equal(imports, 20)
  assert.equal(logins, 0)
  assert.equal(f.log.gate, 1)
  assert.equal(f.log.admin, 0)
})

test('ordinary fresh learner identity uses exact trusted id/email without testUser', () => {
  const expected = {id: 20, email: 'fresh@example.invalid'}
  const user = {...expected, role: 'learner', disabled: false}
  assert.equal(learnerIdentity(user, expected), true)
  for (const change of [{id: 6}, {email: 'other@example.invalid'}, {role: 'admin'}, {disabled: true}]) {
    assert.equal(learnerIdentity({...user, ...change}, expected), false)
  }
})


test('written lesson discovery follows released course links without assuming lesson 10', () => {
  const {writtenLessonRoute} = require('./content-theme.cjs')
  assert.equal(writtenLessonRoute(['/learn/4/83', '/learn/4/83', '/learn/4?lesson=10', '/learn/2/3']), '/learn/4/83')
  for (const links of [[], ['/learn/4?lesson=10'], ['/learn/2/83'], ['https://foreign.invalid/learn/4/83']]) assert.throws(() => writtenLessonRoute(links), /written-lesson-missing/)
  const {allowRequest} = require('./content-theme.cjs')
  const req = {url: 'https://course-hub-private-preview.onrender.com/learn/4/83', method: 'GET'}
  assert.equal(allowRequest(req), false)
  assert.equal(allowRequest(req, '/learn/4/83'), true)
  assert.equal(allowRequest({...req, method: 'POST'}, '/learn/4/83'), false)
})
