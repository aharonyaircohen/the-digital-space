import {test} from 'node:test'
import assert from 'node:assert/strict'
import {learnerReturn} from '../auth/google-config.ts'

test('returns to exact canonical course and lesson within the course space', () => {
  for (const path of ['/c/1', '/c/42/7', '/c/2147483647/2147483647']) assert.equal(learnerReturn(path), path)
})

test('rejects untrusted origins, aliases, and malformed course-space returns', () => {
  for (const path of [
    'https://example.invalid/c/1', '//example.invalid/c/1', '/c/01', '/c/0', '/c/2147483648',
    '/c/1/2147483648', '/c/1?lesson=2', '/c/1#learn', '/c/1/../2', '/c/1/%32', '/c/1/2/3',
    '/c/1\n', '/c/1\u2028', null,
  ]) assert.equal(learnerReturn(path), '/learn')
})

test('keeps recognized legacy destinations unchanged', () => {
  for (const path of ['/learn', '/learn/12', '/learn/12/4']) assert.equal(learnerReturn(path), path)
})
