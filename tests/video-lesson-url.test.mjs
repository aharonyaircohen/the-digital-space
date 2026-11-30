import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  parseLessonFromSearch,
  formatLessonQuery,
  buildLessonUrl,
  resolveInitialLesson,
  isValidLesson,
  decideHistoryAction,
  computeSelectedIndex,
  getNextLesson,
  resolveUrlLessonSync,
  shouldAdvanceAutoNext,
} from '../app/(learner)/_components/video-lesson-url.ts'

// Minimal SearchParamsLike implementation for testing
function makeSearch(params) {
  return {
    get(name) {
      const v = params[name]
      if (v === undefined) return null
      return Array.isArray(v) ? v[0] : v
    },
    has(name) {
      return name in params
    },
  }
}

test('parseLessonFromSearch: valid lesson param', () => {
  assert.equal(parseLessonFromSearch(makeSearch({ lesson: '34' })), 34)
  assert.equal(parseLessonFromSearch(makeSearch({ lesson: ['34'] })), 34)
})

test('parseLessonFromSearch: missing lesson param returns null', () => {
  assert.equal(parseLessonFromSearch(makeSearch({})), null)
  assert.equal(parseLessonFromSearch(makeSearch({ other: 'foo' })), null)
})

test('parseLessonFromSearch: invalid values return null', () => {
  assert.equal(parseLessonFromSearch(makeSearch({ lesson: '0' })), null)
  assert.equal(parseLessonFromSearch(makeSearch({ lesson: '01' })), null) // leading zero
  assert.equal(parseLessonFromSearch(makeSearch({ lesson: '-5' })), null)
  assert.equal(parseLessonFromSearch(makeSearch({ lesson: 'abc' })), null)
  assert.equal(parseLessonFromSearch(makeSearch({ lesson: '' })), null)
  assert.equal(parseLessonFromSearch(makeSearch({ lesson: '1.5' })), null)
  assert.equal(parseLessonFromSearch(makeSearch({ lesson: '9999999999999999' })), null) // too large (>14 digits after first)
})

test('formatLessonQuery', () => {
  assert.equal(formatLessonQuery(34), '?lesson=34')
  assert.equal(formatLessonQuery(1), '?lesson=1')
  assert.equal(formatLessonQuery(999), '?lesson=999')
})

test('buildLessonUrl', () => {
  assert.equal(buildLessonUrl(12, 34), '/learn/12?lesson=34')
  assert.equal(buildLessonUrl(1, 2), '/learn/1?lesson=2')
})

test('resolveInitialLesson: explicit URL param wins', () => {
  assert.equal(resolveInitialLesson(5, 3, [1, 2, 3, 4, 5]), 5)
  assert.equal(resolveInitialLesson(1, 99, [1, 2]), 1)
})

test('resolveInitialLesson: falls back to localStorage when valid', () => {
  assert.equal(resolveInitialLesson(null, 3, [1, 2, 3, 4]), 3)
})

test('resolveInitialLesson: ignores stale localStorage', () => {
  assert.equal(resolveInitialLesson(null, 99, [1, 2, 3]), undefined)
})

test('resolveInitialLesson: no explicit, no valid stored -> undefined', () => {
  assert.equal(resolveInitialLesson(null, null, [1, 2]), undefined)
  assert.equal(resolveInitialLesson(null, 99, [1, 2]), undefined)
})

test('isValidLesson', () => {
  assert.equal(isValidLesson(2, [1, 2, 3]), true)
  assert.equal(isValidLesson(5, [1, 2, 3]), false)
  assert.equal(isValidLesson(1, []), false)
})

test('decideHistoryAction: none when URL already matches', () => {
  assert.equal(decideHistoryAction(5, 5, true), 'none')
  assert.equal(decideHistoryAction(5, 5, false), 'none')
})

test('decideHistoryAction: replace on first visit without ?lesson=', () => {
  assert.equal(decideHistoryAction(null, 3, false), 'replace')
  assert.equal(decideHistoryAction(2, 3, false), 'replace')
})

test('decideHistoryAction: push when URL has different lesson', () => {
  assert.equal(decideHistoryAction(2, 3, true), 'push')
  assert.equal(decideHistoryAction(null, 3, true), 'push')
})

test('decideHistoryAction returns only valid action strings', () => {
  const actions = [
    decideHistoryAction(5, 5, true),
    decideHistoryAction(null, 3, false),
    decideHistoryAction(2, 3, true),
  ]
  assert.deepEqual(actions.sort(), ['none', 'push', 'replace'])
})

// --- Pure helper tests for the three Medium fixes ---

test('computeSelectedIndex: returns 0 when selected is undefined (empty course)', () => {
  const available = [{ id: 1 }, { id: 2 }]
  assert.equal(computeSelectedIndex(available, undefined), 0)
  assert.equal(computeSelectedIndex([], undefined), 0)
})

test('computeSelectedIndex: returns 1-based index when selected is defined', () => {
  const available = [{ id: 10 }, { id: 20 }, { id: 30 }]
  assert.equal(computeSelectedIndex(available, { id: 10 }), 1)
  assert.equal(computeSelectedIndex(available, { id: 20 }), 2)
  assert.equal(computeSelectedIndex(available, { id: 30 }), 3)
  // Selected not in available -> index 0 (findIndex returns -1, +1 = 0)
  assert.equal(computeSelectedIndex(available, { id: 99 }), 0)
})

test('getNextLesson: returns undefined when selected is undefined (empty course)', () => {
  const available = [{ id: 1 }, { id: 2 }]
  assert.equal(getNextLesson(available, undefined), undefined)
  assert.equal(getNextLesson([], undefined), undefined)
})

test('getNextLesson: returns undefined when selected is last lesson', () => {
  const available = [{ id: 1 }, { id: 2 }, { id: 3 }]
  assert.equal(getNextLesson(available, { id: 3 }), undefined)
})

test('getNextLesson: returns the next lesson when selected is not last', () => {
  const available = [{ id: 1 }, { id: 2 }, { id: 3 }]
  assert.deepEqual(getNextLesson(available, { id: 1 }), { id: 2 })
  assert.deepEqual(getNextLesson(available, { id: 2 }), { id: 3 })
})

test('getNextLesson: returns undefined when selected not in available', () => {
  const available = [{ id: 1 }, { id: 2 }]
  assert.equal(getNextLesson(available, { id: 99 }), undefined)
})

test('resolveUrlLessonSync: stale push URLs are ignored; landing on the target applies', () => {
  assert.deepEqual(resolveUrlLessonSync(1, 3), {
    applyLesson: false, clearPendingTarget: false, clearHistoryDestination: false,
  })
  assert.deepEqual(resolveUrlLessonSync(3, 3), {
    applyLesson: true, clearPendingTarget: true, clearHistoryDestination: false,
  })
  assert.equal(resolveUrlLessonSync(2, null).applyLesson, true)
  assert.equal(resolveUrlLessonSync(null, 3).applyLesson, false)
  assert.equal(resolveUrlLessonSync(null, null).applyLesson, false)
})

test('resolveUrlLessonSync: interrupted push retains history destination through an unrelated render', () => {
  let pendingTarget = 3
  let historyDestination = 2
  const render = (urlLesson) => {
    const sync = resolveUrlLessonSync(urlLesson, pendingTarget, historyDestination)
    if (sync.clearPendingTarget) pendingTarget = null
    if (sync.clearHistoryDestination) historyDestination = undefined
    return sync
  }

  // Countdown tick: Next still exposes the old entry after popstate.
  assert.deepEqual(render(1), {
    applyLesson: false, clearPendingTarget: false, clearHistoryDestination: false,
  })
  assert.equal(pendingTarget, 3)
  assert.equal(historyDestination, 2)
  // Even a late push landing cannot consume a different history destination.
  assert.equal(render(3).applyLesson, false)
  assert.equal(pendingTarget, 3)
  assert.equal(historyDestination, 2)

  // Search params finally commit the recorded history destination.
  assert.deepEqual(render(2), {
    applyLesson: true, clearPendingTarget: true, clearHistoryDestination: true,
  })
  assert.equal(pendingTarget, null)
  assert.equal(historyDestination, undefined)
})

test('resolveUrlLessonSync: history without a lesson waits for null and clears guards without applying', () => {
  assert.deepEqual(resolveUrlLessonSync(1, 3, null), {
    applyLesson: false, clearPendingTarget: false, clearHistoryDestination: false,
  })
  assert.deepEqual(resolveUrlLessonSync(null, 3, null), {
    applyLesson: false, clearPendingTarget: true, clearHistoryDestination: true,
  })
  assert.deepEqual(resolveUrlLessonSync(null, 3, 2), {
    applyLesson: false, clearPendingTarget: false, clearHistoryDestination: false,
  })
  assert.equal(resolveUrlLessonSync(2, null, 2).applyLesson, true)
})

test('shouldAdvanceAutoNext: cancels when selected lesson changed away', () => {
  // Countdown started for lesson 1 (the ended lesson), but selected is now lesson 2 -> cancel
  assert.equal(shouldAdvanceAutoNext({ id: 2 }, 1), false)
  // Countdown started for lesson 1, selected is still lesson 1 -> allow (destination would be lesson 2)
  assert.equal(shouldAdvanceAutoNext({ id: 1 }, 1), true)
  // No selected lesson (empty course) -> cancel
  assert.equal(shouldAdvanceAutoNext(undefined, 1), false)
  // No countdown started -> cancel
  assert.equal(shouldAdvanceAutoNext({ id: 1 }, null), false)
  assert.equal(shouldAdvanceAutoNext(undefined, null), false)
})

// Source-contract checks only: read the files as text, never boot the app, and use no real ids.
const source = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

test('video lesson rows stay ListItemButton controls that call choose(), not document links', () => {
  const video = source('app/(learner)/_components/video-course.tsx')
  assert.match(video, /function choose\(lesson: VideoLesson, fromDrawer = false\)/)
  assert.match(video, /<ListItemButton\s+component="button"[\s\S]{0,400}?onClick=\{\(\) => choose\(lesson, fromDrawer\)\}/)
  assert.match(video, /onClick=\{\(\) => choose\(nextLesson\)\}/)
  assert.doesNotMatch(video, /<ListItemButton[\s\S]{0,400}?href=/)
  assert.doesNotMatch(video, /href=\{`\/learn\/\$\{courseId\}\/\$\{lesson\.id\}`\}/)
  assert.doesNotMatch(video, /component=\{Link\}/)
})

test('course page still calls notFound() for an unknown ?lesson= id', () => {
  const page = source('app/(learner)/learn/[courseId]/page.tsx')
  assert.match(page, /const explicit = \(await searchParams\)\.lesson/)
  assert.match(page, /const initialLessonId = course\.format === 'video' && explicit !== undefined/)
  assert.match(page, /\? \(typeof explicit === 'string' \? parseId\(explicit\) : notFound\(\)\)/)
  assert.match(page, /if \(initialLessonId !== undefined && !videoLessons\.some\(\(\{id\}\) => id === initialLessonId\)\) notFound\(\)/)
})

test('lesson page still redirects a video course to the query-string lesson URL', () => {
  const lessonPage = source('app/(learner)/learn/[courseId]/[lessonId]/page.tsx')
  assert.match(lessonPage, /if \(course\.format === 'video'\)[\s\S]{0,200}?redirect\(`\/learn\/\$\{course\.id\}\?lesson=\$\{lessonId\}`\)/)
})

test('the Suspense fallback reuses existing loading copy and adds no new string', () => {
  const page = source('app/(learner)/learn/[courseId]/page.tsx')
  const fallback = page.match(/<Suspense fallback=\{([\s\S]*?<\/Box>)\}>/)?.[1]
  assert.ok(fallback, 'the VideoCourse Suspense fallback must stay')
  assert.match(page, /<Suspense fallback=\{[\s\S]*?<\/Box>\}>\s*<VideoCourse/)
  const existingLabel = source('app/(learner)/_components/course-action.tsx').match(/'([^']*טוען[^']*)'/)?.[1]
  assert.equal(existingLabel, 'טוען…')
  assert.ok(fallback.includes(existingLabel), 'fallback must reuse the existing loading label')
  assert.doesNotMatch(page, /טוען\s+שיעור/)
  assert.doesNotMatch(page, /LearnerLoading/)
})

test('video-course records popstate destination and only clears guards when search params catch up', () => {
  const video = source('app/(learner)/_components/video-course.tsx')
  assert.match(video, /const historyDestination = useRef<number \| null \| undefined>\(undefined\)/)
  assert.match(video, /const onPopState = \(\) => \{\s*historyDestination\.current = parseLessonFromSearch\(new URLSearchParams\(window\.location\.search\)\)/)
  assert.match(video, /addEventListener\('popstate', onPopState\)/)
  assert.match(video, /removeEventListener\('popstate', onPopState\)/)
  const effect = video.match(/useEffect\(\(\) => \{\s*const sync = resolveUrlLessonSync[\s\S]*?\}, \[urlLesson, storageKey, choiceLessonId, availableIds\]\)/)?.[0]
  assert.ok(effect, 'URL-sync effect must use the destination-aware helper')
  assert.match(effect, /resolveUrlLessonSync\(urlLesson, pendingTarget\.current, historyDestination\.current\)/)
  assert.match(effect, /if \(sync\.applyLesson\) \{[\s\S]*?availableIds\.includes\(urlLesson\)[\s\S]*?setChoice\(\{ key: storageKey, id: urlLesson \}\)[\s\S]*?rememberVideoSelection\(storageKey, urlLesson\)/)
  assert.match(effect, /if \(sync\.clearPendingTarget\) pendingTarget\.current = null/)
  assert.match(effect, /if \(sync\.clearHistoryDestination\) historyDestination\.current = undefined/)
  assert.equal((effect.match(/historyDestination\.current =/g) ?? []).length, 1,
    'history destination must only be cleared by the helper decision')
  assert.equal((effect.match(/pendingTarget\.current =/g) ?? []).length, 1,
    'pending target must only be cleared by the helper decision')
  assert.doesNotMatch(video, /historyTraversal|isHistoryTraversal/)
})
