import assert from 'node:assert/strict'
import {mock, test} from 'node:test'
import * as fixture from '../../staging/survey-fixture.ts'

const calls = []
mock.module('../../staging/survey-fixture.ts', {exports:{...fixture,
  seedSurveyFixture:async (...args) => { calls.push(args); return {courseId:10} },
}})
mock.module('../../staging/survey-close-rollback.ts', {exports:{
  closeStagingSurveyRollback:async (...args) => { calls.push(args); return {changed:true} },
}})
const {surveyStagingFixture, surveyStagingCloseRollback} = await import('../../surveys/verification-endpoints.ts')
const origin = 'https://staging.example.test'
const pool = {connect(){throw Error('No live database access')}}
const environment = {APP_ENV:'staging', RENDER:'true', RENDER_SERVICE_ID:'srv-dc3hk5gu01pc73emb7n0',
  RENDER_EXTERNAL_HOSTNAME:'course-hub-private-preview.onrender.com',
  DATABASE_URL:'postgres://fixture:fixture@dpg-dcnam6lckfvc73db38e0-a/course_hub_private_preview_db_20261225',
  EMAIL_SENDING_ENABLED:'false', CMS_SURVEY_QA_FIXTURE_ENABLED:'true', CMS_SURVEY_QA_LEARNER_ID:'6'}
function request(body, {query='', contentLength, user, requestOrigin=origin, signal} = {}) {
  const headers = new Headers({origin:requestOrigin})
  if (contentLength !== undefined) headers.set('content-length',contentLength)
  return Object.assign(new Request(origin+'/admin/api/survey-staging-close-rollback'+query,
    {method:'POST', body, duplex:'half', headers, signal}), {
    user:user ?? {id:5,collection:'users',role:'admin',disabled:false},
    payload:{config:{serverURL:origin},db:{pool}},
  })
}
const empty = () => new ReadableStream({start(controller){controller.close()}})

test('parameterless staging POSTs accept empty bodies and reject input before operations', async t => {
  const saved = {...process.env}
  Object.assign(process.env,environment)
  try {
    for (const handler of [surveyStagingCloseRollback,surveyStagingFixture]) {
      await t.test(handler.name, async t => {
        for (const contentLength of [undefined,'0']) {
          for (const body of [null,empty()]) {
            await t.test(`accept ${body === null ? 'null' : 'empty stream'}, length ${contentLength}`, async () => {
              const before = calls.length
              const req = request(body,{contentLength})
              assert.equal(req.body,body)
              const response = await handler(req)
              assert.equal(response.status,200)
              assert.equal((await response.json()).ok,true)
              assert.deepEqual(calls.slice(before),[[pool,5]])
              if (body) assert.equal(body.locked,false)
            })
          }
        }
        await t.test('reject one byte and cancel without draining', async () => {
          let cancelled = false
          const body = new ReadableStream({start(c){c.enqueue(new Uint8Array([1]))},cancel(){cancelled=true}})
          const before = calls.length
          const response = await handler(request(body))
          assert.equal(response.status,400)
          assert.deepEqual(await response.json(),{error:'Invalid request'})
          assert.equal(cancelled,true)
          assert.equal(body.locked,false)
          assert.equal(calls.length,before)
        })
        await t.test('reject a byte after an empty chunk', async () => {
          let cancelled = false
          const body = new ReadableStream({start(c){
            c.enqueue(new Uint8Array(0))
            c.enqueue(new Uint8Array([1]))
          },cancel(){cancelled=true}})
          const before = calls.length
          const response = await handler(request(body))
          assert.equal(response.status,400)
          assert.deepEqual(await response.json(),{error:'Invalid request'})
          assert.equal(cancelled,true)
          assert.equal(body.locked,false)
          assert.equal(calls.length,before)
        })
        for (const scenario of ['empty chunk cap', 'stalled read', 'already aborted', 'mid-read abort', 'stalled cancel', 'rejecting cancel', 'eight empty chunks']) {
          await t.test(scenario, {timeout:3000}, async () => {
            const abort = new AbortController()
            let pulls = 0
            let cancelled = false
            let abortTimer
            const body = new ReadableStream({
              start(c) {
                if (scenario.includes('cancel')) c.enqueue(new Uint8Array([1]))
                if (scenario === 'eight empty chunks') {
                  for (let i = 0; i < 8; i++) c.enqueue(new Uint8Array(0))
                  c.close()
                }
              },
              pull(c) {
                pulls++
                if (scenario === 'empty chunk cap') c.enqueue(new Uint8Array(0))
                if (scenario === 'mid-read abort') abortTimer = setTimeout(() => abort.abort(), 20)
              },
              cancel() {
                cancelled = true
                if (scenario === 'rejecting cancel') return Promise.reject(Error('cancel failed'))
                return new Promise(() => {})
              },
            })
            if (scenario === 'already aborted') abort.abort()
            const before = calls.length
            const started = performance.now()
            try {
              const response = await handler(request(body,{signal:abort.signal}))
              const accepted = scenario === 'eight empty chunks'
              assert.equal(response.status,accepted ? 200 : 400)
              assert.deepEqual(await response.json(),accepted
                ? {ok:true,...(handler === surveyStagingFixture ? {courseId:10} : {changed:true})}
                : {error:'Invalid request'})
              assert.equal(calls.length,before + Number(accepted))
              assert.equal(body.locked,false)
              assert.ok(performance.now()-started < (scenario === 'stalled read' ? 2000 : 500), 'response must be bounded')
              if (scenario === 'stalled read') assert.ok(performance.now()-started >= 900)
              if (!accepted && scenario !== 'already aborted') assert.equal(cancelled,true)
              if (scenario === 'empty chunk cap') assert.ok(pulls <= 10,'empty chunk work must be capped')
            } finally { clearTimeout(abortTimer) }
          })
        }
        await t.test('reject query even with an empty stream', async () => {
          const before = calls.length
          const body = empty()
          const response = await handler(request(body,{query:'?write=true'}))
          assert.equal(response.status,400)
          assert.deepEqual(await response.json(),{error:'Invalid request'})
          assert.equal(body.locked,false)
          assert.equal(calls.length,before)
        })
        await t.test('reject unreadable stream', async () => {
          const body = new ReadableStream({start(c){c.error(Error('unreadable'))}})
          const before = calls.length
          const response = await handler(request(body))
          assert.equal(response.status,400)
          assert.deepEqual(await response.json(),{error:'Invalid request'})
          assert.equal(body.locked,false)
          assert.equal(calls.length,before)
        })
      })
    }
  } finally {
    for (const key of Object.keys(environment)) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  }
})
