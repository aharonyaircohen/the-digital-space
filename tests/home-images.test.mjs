import test from 'node:test'
import assert from 'node:assert/strict'
import {uniqueHomeImages} from '../site/home-images.ts'

test('homepage retains approved first-use imagery and credits without mutating CMS objects', () => {
  const unique = uniqueHomeImages()
  const first = {title: 'Existing card', image: 'https://images.unsplash.com/approved?width=1000', imageAlt: 'Existing alt', imageCredit: 'Existing credit'}
  const duplicate = {...first, image: 'https://images.unsplash.com/approved?width=800#crop'}
  const before = structuredClone(duplicate)
  assert.equal(unique(first), first)
  assert.deepEqual(unique(duplicate), {...duplicate, image: null, imageAlt: null, imageCredit: null})
  assert.deepEqual(duplicate, before)
  const different = {...first, image: 'https://images.unsplash.com/another-approved'}
  assert.equal(unique(different), different)
  const empty = {title: 'Text-led card', image: null}
  assert.equal(unique(empty), empty)
  assert.equal(uniqueHomeImages()(first), first, 'a new render starts with a fresh image registry')
})
