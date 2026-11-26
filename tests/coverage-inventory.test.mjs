import assert from 'node:assert/strict'
import test from 'node:test'
import { classifySources } from './coverage-inventory.mjs'

const tree = ['tests/check.ts', 'collections/a.ts', 'app/(learner)/page.tsx', 'auth/b.ts']
test('gives omitted application paths an explicit unmeasured classification', () => {
  assert.deepEqual(classifySources(tree, ['auth/b.ts', 'auth/b.ts']), {
    total: 3, reportedMeasured: ['auth/b.ts'], unmeasured: ['app/(learner)/page.tsx', 'collections/a.ts'],
  })
  assert.equal(classifySources(tree, []).unmeasured.length, 3)
})
test('rejects paths outside the pinned application tree and an empty denominator', () => {
  assert.throws(() => classifySources(tree, ['tests/check.ts']), /outside pinned/)
  assert.throws(() => classifySources(tree, ['auth/renamed.ts']), /outside pinned/)
  assert.throws(() => classifySources(['tests/check.ts'], []), /No application sources/)
})
