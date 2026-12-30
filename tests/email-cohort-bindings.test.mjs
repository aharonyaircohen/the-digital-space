import assert from 'node:assert/strict'
import test from 'node:test'
import {cohortTemplateKey} from '../emails/readiness/bindings.ts'

test('cohort template identity isolates cohorts while retaining a stable logical key', () => {
  assert.equal(cohortTemplateKey(1, 'day-1'), 'cohort-1-day-1')
  assert.notEqual(cohortTemplateKey(1, 'welcome'), cohortTemplateKey(2, 'welcome'))
  assert.equal(cohortTemplateKey(2147483647, 'a'.repeat(30)).length <= 60, true)
})
test('cohort template identity rejects missing or ambiguous identity', () => {
  for (const id of [null, undefined, 0, -1, 1.1, NaN, Infinity, 2147483648, '1']) {
    assert.throws(() => cohortTemplateKey(id, 'welcome'))
  }
  for (const key of ['', 'Welcome', 'day_1', 'welcome\n', 'x'.repeat(31), '../welcome', 'a:welcome']) {
    assert.throws(() => cohortTemplateKey(1, key))
  }
})
