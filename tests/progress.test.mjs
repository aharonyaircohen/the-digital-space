import assert from 'node:assert/strict'
import test from 'node:test'
import {completionEvents, progressTotals, summarizeProgress, transitionProgress} from '../progress/domain.ts'

const at = '2026-11-28T10:00:00.000Z'
const later = '2026-11-28T11:00:00.000Z'
const newest = '2026-11-28T12:00:00.000Z'

test('counts only published lessons and resumes the most recently viewed incomplete lesson', () => {
  const lessons = [1, 2, 3, 4].map(id => ({id, position: id, published: id !== 3}))
  const progress = [
    {lessonId: 1, ...transitionProgress(undefined, 'view', later)},
    {lessonId: 2, ...transitionProgress(undefined, 'view', at)},
    {lessonId: 3, ...transitionProgress(undefined, 'complete', newest)},
    {lessonId: 4, ...transitionProgress(undefined, 'complete', newest)},
  ]
  assert.deepEqual(summarizeProgress(lessons, progress), {
    completed: 1, total: 3, percent: 33, complete: false, completedLessonIds: [4], resumeLessonId: 1,
  })
  assert.deepEqual(summarizeProgress([{id: 3, position: 1, published: false}], progress), {
    completed: 0, total: 0, percent: 0, complete: false, completedLessonIds: [], resumeLessonId: null,
  })
  assert.equal(progressTotals(199, 200).percent, 99)
})

test('view, complete, re-view and undo preserve timestamps and explicit state', () => {
  const viewed = transitionProgress(undefined, 'view', at)
  assert.deepEqual(viewed, {status: 'in_progress', firstViewedAt: at, lastViewedAt: at, completedAt: null})
  const complete = transitionProgress(viewed, 'complete', later)
  assert.deepEqual(complete, {status: 'completed', firstViewedAt: at, completedAt: later, lastViewedAt: at})
  assert.equal(transitionProgress(complete, 'complete', newest), complete)
  const revisited = transitionProgress(complete, 'view', newest)
  assert.deepEqual(revisited, {...complete, lastViewedAt: newest})
  assert.deepEqual(transitionProgress(revisited, 'undo', newest), {...revisited, completedAt: null, status: 'in_progress'})
  assert.equal(transitionProgress(viewed, 'undo', later), viewed)
  assert.equal(transitionProgress(undefined, 'undo', later), undefined)
})

test('completion events are emitted once per transition including deliberate re-completion', () => {
  const actions = ['view', 'complete', 'complete', 'view', 'undo', 'undo', 'complete']
  const events = []
  let previous
  for (const action of actions) {
    const next = transitionProgress(previous, action, at)
    events.push(completionEvents(previous?.status ?? 'not_started', next?.status ?? 'not_started',
      previous?.status === 'completed', next?.status === 'completed'))
    previous = next
  }
  assert.deepEqual(events, [[], ['lesson_completed', 'course_completed'], [], [], [], [],
    ['lesson_completed', 'course_completed']])
  assert.deepEqual(completionEvents('in_progress', 'completed', false, false), ['lesson_completed'])
})
