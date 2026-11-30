import assert from 'node:assert/strict'
import test from 'node:test'
import {resolvePreviewStage} from '../surveys/domain.ts'

test('resolvePreviewStage returns null for non-test users', () => {
  // Normal learner
  assert.equal(resolvePreviewStage('before', {role: 'learner', disabled: false, testUser: false}), null)
  // Admin
  assert.equal(resolvePreviewStage('before', {role: 'admin', disabled: false, testUser: true}), null)
  // Disabled learner
  assert.equal(resolvePreviewStage('before', {role: 'learner', disabled: true, testUser: true}), null)
  // No user
  assert.equal(resolvePreviewStage('before', null), null)
  assert.equal(resolvePreviewStage('before', undefined), null)
})

test('resolvePreviewStage returns null for invalid preview param', () => {
  const testUser = {role: 'learner', disabled: false, testUser: true}
  assert.equal(resolvePreviewStage(null, testUser), null)
  assert.equal(resolvePreviewStage(undefined, testUser), null)
  assert.equal(resolvePreviewStage('invalid', testUser), null)
  assert.equal(resolvePreviewStage('', testUser), null)
})

test('resolvePreviewStage returns stage for valid preview param and test user', () => {
  const testUser = {role: 'learner', disabled: false, testUser: true}
  assert.equal(resolvePreviewStage('before', testUser), 'before')
  assert.equal(resolvePreviewStage('after', testUser), 'after')
})