import assert from 'node:assert/strict'
import test from 'node:test'
import {contentIsVisible, courseContent, lessonContent, learnerViewer, systemViewer, visibilitySql, visibilityWhere} from '../content/visibility.ts'

const now = new Date('2026-12-08T19:00:00Z')
const viewer = {kind: 'learner', userId: 7, previewCourseIds: [41]}

test('preview predicate restricts draft course/lesson to authoritative course scope', () => {
  for (const [descriptor, row] of [
    [courseContent, {id: 41, state: 'draft'}],
    [lessonContent, {course: 41, state: 'draft', publishAt: '2099-01-01'}],
    [lessonContent, {course: {id: 41}, state: 'draft'}],
  ]) {
    assert.equal(contentIsVisible(descriptor, row, now, viewer), true)
    assert.equal(contentIsVisible(descriptor, row, now, systemViewer), false)
    assert.equal(contentIsVisible(descriptor, row, now, {kind: 'learner', userId: 8}), false)
  }
  assert.equal(contentIsVisible(courseContent, {id: 42, state: 'draft'}, now, viewer), false)
  assert.equal(contentIsVisible(lessonContent, {course: 42, state: 'draft'}, now, viewer), false)
  assert.equal(contentIsVisible(lessonContent, {course: 41, state: 'published', publishAt: '2099-01-01'}, now, viewer), false)
  assert.equal(contentIsVisible(courseContent, {id: 41, state: 'archived'}, now, viewer), false)
  assert.equal(contentIsVisible(courseContent, {id: 41, state: 'draft'}, now, {...viewer, kind: 'baseline'}), false)
})

test('preview SQL uses shared bindings, preserves scheduling, and baseline ignores stray scope', () => {
  const parameters = [7]
  const sql = visibilitySql(lessonContent, {alias: 'l', parameters}, viewer)
  assert.match(sql, /l.course_id = ANY\(\$2::int\[\]\)/)
  assert.deepEqual(parameters, [7, [41]])
  const scheduled = visibilitySql(lessonContent, {alias: 'l', parameters, form: 'scheduled'}, viewer)
  assert.doesNotMatch(scheduled, /draft|ANY/)
  assert.equal(parameters.length, 2)
  assert.equal(visibilitySql(courseContent, {alias: 'c', parameters}, {...viewer, kind: 'baseline'}), "c.state = 'published'")
  assert.deepEqual(visibilityWhere(courseContent, now, viewer), {or: [
    {state: {equals: 'published'}}, {and: [{state: {equals: 'draft'}}, {id: {in: [41]}}]},
  ]})
})

test('learner resolver binds identity and reads active enrollment/capability from DB', async () => {
  const calls = []
  const db = {query: async (sql, params) => {calls.push({sql, params}); return {rows: [{course_id: 41}]}}}
  assert.deepEqual(await learnerViewer(db, 7), viewer)
  assert.deepEqual(calls[0].params, [7])
  assert.match(calls[0].sql, /e.revoked_at IS NULL/)
  assert.match(calls[0].sql, /u.can_preview_drafts/)
  assert.match(calls[0].sql, /NOT u.disabled/)
})
