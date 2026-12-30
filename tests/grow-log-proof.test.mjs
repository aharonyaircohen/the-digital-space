import test from 'node:test'
import assert from 'node:assert/strict'
import {assertGrowReceiptLogs} from './helpers/grow-log-proof.mjs'

const review = JSON.stringify({event:'grow_webhook_needs_review'})
const duplicate = JSON.stringify({event:'grow_webhook_duplicate'})
const valid = review + '\n' + duplicate

test('Grow smoke logs require missing-reference review and duplicate without a processed outcome', () => {
  assert.doesNotThrow(() => assertGrowReceiptLogs(valid))
  for (const log of ['', review, duplicate, '{"event":"grow_webhook_processed"}']) {
    assert.throws(() => assertGrowReceiptLogs(log), /Missing Grow structured/)
  }
})

test('Grow smoke logs reject callback tokens and private fixture payloads even with expected events', () => {
  for (const leak of ['/api/webhooks/grow-make/' + 'a'.repeat(64), '/api/webhooks/grow/' + 'a'.repeat(64), 'grow-route-fixture', 'grow-private-fixture']) {
    assert.throws(() => assertGrowReceiptLogs(valid + '\n' + leak), /Grow token or fixture payload/)
  }
})
