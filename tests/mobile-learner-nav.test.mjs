import assert from 'node:assert/strict'
import test from 'node:test'
import { avatarInitials, displayName, isCurrentCourse, isCurrentCoursesHome } from '../app/(learner)/_components/learner-nav-identity.ts'

test('displayName uses the trimmed name when present', () => {
  assert.equal(displayName({ name: '  אהרן כהן  ', email: 'learner@example.com' }), 'אהרן כהן')
  assert.equal(displayName({ name: '  milga  ', email: 'learner@example.com' }), 'milga')
})

test('displayName falls back to the email local part', () => {
  assert.equal(displayName({ name: '   ', email: ' learner@example.com ' }), 'learner')
  assert.equal(displayName({ email: 'ron.coen@gmail.com' }), 'ron.coen')
  assert.equal(displayName({ name: null, email: 'example@sample.test' }), 'example')
})

test('displayName handles missing local parts and empty input', () => {
  assert.equal(displayName({ name: '', email: '@example.com' }), '@example.com')
  assert.equal(displayName({ email: 'example.com' }), 'example.com')
  assert.equal(displayName({}), '')
  assert.equal(displayName({ name: '  ', email: '  ' }), '')
})

test('avatarInitials takes the first code point of the display name', () => {
  assert.equal(avatarInitials({ name: 'אהרן כהן' }), 'א')
  assert.equal(avatarInitials({ name: 'milga' }), 'M')
  assert.equal(avatarInitials({ email: 'ron.coen@gmail.com' }), 'R')
  assert.equal(avatarInitials({}), '?')
})

test('isCurrentCourse matches only the course page and its lessons', () => {
  assert.equal(isCurrentCourse('/learn/5', 5), true)
  assert.equal(isCurrentCourse('/learn/5/12', 5), true)
  assert.equal(isCurrentCourse('/learn/52', 5), false)
  assert.equal(isCurrentCourse('/learn', 5), false)
  assert.equal(isCurrentCourse('/learn/preview', 5), false)
  assert.equal(isCurrentCourse('/learn/1', 12), false)
})

test('isCurrentCoursesHome is exact', () => {
  assert.equal(isCurrentCoursesHome('/learn'), true)
  assert.equal(isCurrentCoursesHome('/learn/5'), false)
  assert.equal(isCurrentCoursesHome('/learn/preview'), false)
})
