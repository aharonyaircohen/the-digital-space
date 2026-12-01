import assert from 'node:assert/strict'
import test from 'node:test'
import { isExactPreviewQuery } from '../app/(learner)/learn/[courseId]/survey/preview-query.ts'

test('isExactPreviewQuery accepts exact preview=before', () => {
  assert.equal(isExactPreviewQuery({preview: 'before'}), true)
})

test('isExactPreviewQuery accepts exact preview=after', () => {
  assert.equal(isExactPreviewQuery({preview: 'after'}), true)
})

test('isExactPreviewQuery rejects extra keys', () => {
  assert.equal(isExactPreviewQuery({preview: 'before', next: 'https://evil.example'}), false)
  assert.equal(isExactPreviewQuery({preview: 'after', foo: 'bar'}), false)
})

test('isExactPreviewQuery rejects invalid preview values', () => {
  assert.equal(isExactPreviewQuery({preview: 'evil'}), false)
  assert.equal(isExactPreviewQuery({preview: 'before '}), false)
  assert.equal(isExactPreviewQuery({preview: ''}), false)
  assert.equal(isExactPreviewQuery({preview: 'Before'}), false)
  assert.equal(isExactPreviewQuery({preview: 'AFTER'}), false)
})

test('isExactPreviewQuery rejects duplicate preview parameters (array)', () => {
  assert.equal(isExactPreviewQuery({preview: ['before', 'after']}), false)
  assert.equal(isExactPreviewQuery({preview: ['before', 'before']}), false)
})

test('isExactPreviewQuery rejects missing preview parameter', () => {
  assert.equal(isExactPreviewQuery({}), false)
  assert.equal(isExactPreviewQuery({foo: 'bar'}), false)
})

test('isExactPreviewQuery rejects undefined preview value', () => {
  assert.equal(isExactPreviewQuery({preview: undefined}), false)
})