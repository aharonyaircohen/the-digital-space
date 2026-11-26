import { test } from 'node:test'
import assert from 'node:assert/strict'
import { logoutLearner } from '../auth/learner-logout.ts'

const googlePath = '/auth/google/logout'
const nativePath = '/api/users/logout'
function synthetic(...replies) {
  const calls = []
  const post = async path => {
    calls.push(path)
    assert(replies.length)
    const reply = replies.shift()
    if (reply instanceof Error) throw reply
    return reply
  }
  return {post,calls}
}
const empty = status => new Response(null,{status})
const invalid = payload => Response.json(payload,{status:400})

test('revokes Google then native, including missing Google route / absent native session',async () => {
  for (const [g,n] of [[204,204],[404,401]]) {
    const {post,calls} = synthetic(empty(g),empty(n))
    await logoutLearner(post)
    assert.deepEqual(calls,[googlePath,nativePath])
  }
})

test('recognizes only Payload’s precise already-absent 400 result',async () => {
  const {post,calls} = synthetic(empty(200),invalid({errors:[{message:'No User'}]}))
  await logoutLearner(post)
  assert.deepEqual(calls,[googlePath,nativePath])
})

test('Google transport/server failure stops before native request and is not reported as success',async () => {
  for (const [reply,pattern] of [[empty(503),/Google logout failed/],[new Error('offline'),/offline/]]) {
    const {post,calls} = synthetic(reply)
    await assert.rejects(logoutLearner(post),pattern)
    assert.deepEqual(calls,[googlePath])
  }
})

test('native unexpected status or malformed/ambiguous absent-session body stays a failure',async () => {
  const cases = [
    empty(403),empty(500),new Response('not JSON',{status:400}),
    invalid(null),invalid({errors:[]}),invalid({errors:[null]}),
    invalid({errors:[{message:'no user'}]}),invalid({errors:[{message:'No User'},{message:'Forbidden'}]}),
  ]
  for (const reply of cases) {
    const {post,calls} = synthetic(empty(404),reply)
    await assert.rejects(logoutLearner(post),/Native logout failed/)
    assert.deepEqual(calls,[googlePath,nativePath])
  }
})

test('native rejected request keeps the rejection after a confirmed first logout',async () => {
  const failure = new Error('native timeout')
  const {post,calls} = synthetic(empty(204),failure)
  await assert.rejects(logoutLearner(post),err => err === failure)
  assert.deepEqual(calls,[googlePath,nativePath])
})
