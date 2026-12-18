import test from 'node:test'
import assert from 'node:assert/strict'
import {loadRelatedArticles, RELATED_FETCH_LIMIT, RELATED_SHOWN} from '../site/article-related.ts'

const docs = [
  {id: 1, sourceId: 1001, topic: 'מים', publishedAt: '2026-05-01T00:00:00.000Z'},
  {id: 2, sourceId: 1002, topic: 'מים', publishedAt: '2026-04-01T00:00:00.000Z'},
  {id: 3, sourceId: 1003, topic: 'מים', publishedAt: '2026-03-01T00:00:00.000Z'},
]

function payload(rows) {
  const calls = []
  const find = async query => {
    calls.push(query)
    const topic = query.where && query.where.topic && query.where.topic.equals
    const found = rows.filter(a => !topic || a.topic === topic)
    return {docs: query.limit ? found.slice(0, query.limit) : found}
  }
  return {find, calls}
}

test('related articles use one published-only bounded query and keep source order', async () => {
  assert.equal(RELATED_FETCH_LIMIT, 3)
  assert.equal(RELATED_SHOWN, 2)
  const {find, calls} = payload(docs)
  const result = await loadRelatedArticles({find}, {id: 99, sourceId: 999, topic: 'מים'})
  assert.equal(calls.length, 1)
  assert.equal(calls[0].collection, 'site-articles')
  assert.equal(calls[0].overrideAccess, false)
  assert.equal(calls[0].draft, false)
  assert.equal(calls[0].limit, 3)
  assert.deepEqual(calls[0].where, {topic: {equals: 'מים'}})
  assert.deepEqual(calls[0].sort, ['-publishedAt', '-sourceId'])
  assert.deepEqual(result.map(a => a.id), [1, 2], 'cap keeps the first two in source order')
})

test('the current article is excluded by identity and cannot crowd out the cap', async () => {
  const {find} = payload(docs)
  assert.deepEqual((await loadRelatedArticles({find}, {id: 1, sourceId: 1001, topic: 'מים'})).map(a => a.id), [2, 3])
  assert.deepEqual((await loadRelatedArticles({find}, {id: 41, sourceId: 1001, topic: 'מים'})).map(a => a.id), [2, 3])
  assert.deepEqual((await loadRelatedArticles({find}, {id: 1, sourceId: 41, topic: 'מים'})).map(a => a.id), [2, 3])
})

test('singleton, empty and unrecognized topics never invent related articles', async () => {
  const single = payload([docs[0]])
  assert.deepEqual(await loadRelatedArticles({find: single.find}, {id: 1, sourceId: 1001, topic: 'מים'}), [])
  assert.equal(single.calls.length, 1)
  const empty = payload([])
  assert.deepEqual(await loadRelatedArticles({find: empty.find}, {id: 1, sourceId: 1001, topic: 'מים'}), [])
  const skipped = payload(docs)
  assert.deepEqual(await loadRelatedArticles({find: skipped.find}, {id: 1, sourceId: 1001, topic: 'לא מוכר'}), [])
  assert.equal(skipped.calls.length, 0)
})
