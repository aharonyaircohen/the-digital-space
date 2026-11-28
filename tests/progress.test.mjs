import assert from 'node:assert/strict'
import test from 'node:test'
import {completionEventCandidates, progressTotals, summarizeProgress, transitionProgress} from '../progress/domain.ts'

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

function recordCompletions(actions) {
  const courseId = 8
  const userId = 42
  const statuses = new Map()
  const outbox = new Set()
  const courseComplete = ids => ids.every(id => statuses.get(id)?.status === 'completed')
  return actions.map(({lessonId, action, published}) => {
    const wasComplete = courseComplete(published)
    const previous = statuses.get(lessonId)
    const next = transitionProgress(previous, action, at)
    statuses.set(lessonId, next)
    const candidates = completionEventCandidates({userId, courseId, lessonId},
      previous?.status ?? 'not_started', next?.status ?? 'not_started', wasComplete, courseComplete(published))
    return candidates.flatMap(({idempotencyKey}) => {
      if (outbox.has(idempotencyKey)) return []
      outbox.add(idempotencyKey)
      return [idempotencyKey]
    })
  })
}

test('duplicate completions and undo followed by redo do not add outbox events', () => {
  const actions = ['view', 'complete', 'complete', 'view', 'undo', 'undo', 'complete']
  assert.deepEqual(recordCompletions(actions.map(action => ({lessonId: 5, action, published: [5]}))),
    [[], ['lesson_completed:42:5', 'course_completed:42:8'], [], [], [], [], []])
})

test('a newly published lesson gets its first event without repeating course completion', () => {
  assert.deepEqual(recordCompletions([
    {lessonId: 5, action: 'complete', published: [5]},
    {lessonId: 6, action: 'complete', published: [5, 6]},
    {lessonId: 6, action: 'complete', published: [5, 6]},
  ]), [['lesson_completed:42:5', 'course_completed:42:8'], ['lesson_completed:42:6'], []])
})
