import assert from 'node:assert/strict'
import test from 'node:test'
import { learnerRecordId } from '../app/(learner)/_components/learner-record-id.ts'

test('accepts canonical positive IDs through the schema maximum', () => {
  for (const [text, value] of [['1', 1], ['42', 42], ['2147483647', 2147483647]]) {
    assert.equal(learnerRecordId(text), value)
  }
})

test('rejects malformed identifiers and values beyond the schema range', () => {
  for (const text of ['', '0', '01', '-1', '+1', ' 1', '1\n', '1.0', '1e2', '2147483648', '10000000000']) {
    assert.equal(learnerRecordId(text), null)
  }
})
