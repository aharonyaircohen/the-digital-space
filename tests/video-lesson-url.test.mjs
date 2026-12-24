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
  resolveSelectedLesson,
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

test('buildLessonUrl: empty or missing hash adds no fragment', () => {
  assert.equal(buildLessonUrl(12, 34), '/learn/12?lesson=34')
  assert.equal(buildLessonUrl(12, 34, ''), '/learn/12?lesson=34')
  assert.equal(buildLessonUrl(12, 34, '#'), '/learn/12?lesson=34')
})

test('buildLessonUrl: preserves a present hash with or without the leading #', () => {
  assert.equal(buildLessonUrl(12, 34, '#survey-comparison'), '/learn/12?lesson=34#survey-comparison')
  assert.equal(buildLessonUrl(12, 34, 'survey-comparison'), '/learn/12?lesson=34#survey-comparison')
  assert.equal(buildLessonUrl(12, 34, '#survey-after'), '/learn/12?lesson=34#survey-after')
  assert.equal(buildLessonUrl(12, 34, '#survey-before'), '/learn/12?lesson=34#survey-before')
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

const recordings = [{ id: 101 }, { id: 202 }, { id: 303 }]

// Each render reads committed search params afresh; navigation intentions are not inputs.
function selectedFromUrl(lesson, restored = 303) {
  const search = new URLSearchParams(lesson === null ? '' : `lesson=${lesson}`)
  return resolveSelectedLesson(parseLessonFromSearch(search), restored, recordings)
}

test('resolveSelectedLesson: URL wins, then valid restoration, then first available', () => {
  assert.equal(selectedFromUrl(101, 202), recordings[0])
  assert.equal(selectedFromUrl(null, 202), recordings[1])
  assert.equal(selectedFromUrl(null, null), recordings[0])
  assert.equal(selectedFromUrl(null, 999), recordings[0])
  assert.equal(resolveSelectedLesson(null, null, []), undefined)
  assert.equal(resolveSelectedLesson(null, 101, []), undefined)
  // Unknown explicit IDs never silently select another recording (page returns 404).
  assert.equal(selectedFromUrl(999, 202), undefined)
})

test('selection follows committed URL on Back and Forward despite a different restored lesson', () => {
  const committed = [101, 202, 303, 202, 101, 202, 303]
  assert.deepEqual(committed.map(id => selectedFromUrl(id)?.id), committed)
})

test('a click superseding pending Back follows the later clicked URL without a leftover guard', () => {
  // Lesson 303 is current; Back requests 202, then a click requests 101.
  // Whichever commits is rendered; the later clicked URL must win.
  assert.equal(selectedFromUrl(303)?.id, 303)
  assert.equal(selectedFromUrl(202)?.id, 202)
  assert.equal(selectedFromUrl(101)?.id, 101)
})

test('an interrupted push cannot reject either a committed history URL or clicked URL', () => {
  // A push to 303 is interrupted by Back to 101; no target is stored in selection.
  for (const committed of [[202, 101], [202, 303, 101], [202, 101, 303]]) {
    assert.deepEqual(committed.map(id => selectedFromUrl(id)?.id), committed)
  }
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
  assert.match(video, /<ListItemButton\s+component="button"[\s\S]{0,400}?onClick=\{\(\) => choose\(video, fromDrawer\)\}/)
  assert.match(video, /if \(ready && video\) \{ event\.preventDefault\(\); choose\(video\) \}/)
  assert.match(video, /component="a" href=\{lessonHref\(courseId, lesson\)\}/)
  assert.doesNotMatch(video, /href=\{`\/learn\/\$\{courseId\}\/\$\{lesson\.id\}`\}/)
  assert.doesNotMatch(video, /component=\{Link\}/)
})

test('course page still calls notFound() for an unknown ?lesson= id', () => {
  const page = source('app/(learner)/learn/[courseId]/page.tsx')
  assert.match(page, /const explicit = \(await searchParams\)\.lesson/)
  // initialLessonId is declared with let, then assigned inside an if block for video courses
  assert.match(page, /let initialLessonId: number \| undefined = undefined/)
  assert.match(page, /if \(course\.format === 'video' && explicit !== undefined\)/)
  assert.match(page, /if \(typeof explicit !== 'string'\) notFound\(\)/)
  assert.match(page, /initialLessonId = parseId\(explicit\)/)
  assert.match(page, /if \(!videoLessons\.some\(\(\{id\}\) => id === initialLessonId\)\) notFound\(\)/)
})

test('lesson page still redirects a video course to the query-string lesson URL', () => {
  const lessonPage = source('app/(learner)/learn/[courseId]/[lessonId]/page.tsx')
  assert.match(lessonPage, /if \(course\.format === 'video'\)[\s\S]{0,200}?redirect\(`\/learn\/\$\{course\.id\}\?lesson=\$\{lessonId\}`\)/)
})

test('the Suspense fallback reuses existing loading copy and adds no new string', () => {
  const page = source('app/(learner)/learn/[courseId]/page.tsx')
  // Find the INNER Suspense that wraps VideoCourse (inside CourseContent), not the outer LearnerLoading one
  const videoCourseSuspenseMatch = page.match(/<Suspense fallback=\{([\s\S]*?<\/Box>)\}>\s*<VideoCourse/)
  const fallback = videoCourseSuspenseMatch?.[1]
  assert.ok(fallback, 'the VideoCourse Suspense fallback must stay')
  const existingLabel = source('app/(learner)/_components/course-action.tsx').match(/'([^']*טוען[^']*)'/)?.[1]
  assert.equal(existingLabel, 'טוען…')
  assert.ok(fallback.includes(existingLabel), 'fallback must reuse the existing loading label')
  assert.doesNotMatch(fallback, /טוען\s+שיעור/)
  // The inner VideoCourse fallback must not use LearnerLoading (it reuses the existing "טוען…" label)
  assert.doesNotMatch(fallback, /LearnerLoading/)
})

test('video-course derives selection directly from search params and keys the player by that lesson', () => {
  const video = source('app/(learner)/_components/video-course.tsx')
  assert.match(video, /const searchParams = useSearchParams\(\)/)
  assert.match(video, /const urlLesson = parseLessonFromSearch\(searchParams\)/)
  assert.match(video, /const selected = resolveSelectedLesson\(urlLesson, restored, available\)/)
  assert.match(video, /<YouTubePlayer key=\{selected\.id\}[^>]*lessonId=\{selected\.id\}[^>]*videoId=\{selected\.videoId\}/)
  assert.doesNotMatch(video, /\b(?:choice|setChoice|pendingTarget|historyDestination|resolveUrlLessonSync|shouldApplyUrlLesson|popstate)\b/)
  const helpers = source('app/(learner)/_components/video-lesson-url.ts')
  assert.doesNotMatch(helpers, /pendingTarget|historyDestination|resolveUrlLessonSync|shouldApplyUrlLesson/)
})

test('choose and auto-next navigate through the router without a client lesson selection', () => {
  const video = source('app/(learner)/_components/video-course.tsx')
  const choose = video.slice(video.indexOf('  function choose('), video.indexOf('  // On first hydration'))
  const advance = video.match(/if \(autoNextReady\(autoNext\.deadline, now, false\)\) \{([\s\S]*?)\n        return/)?.[1]
  assert.ok(advance, 'auto-next advancement must navigate only after the deadline')
  for (const navigation of [choose, advance]) {
    assert.match(navigation, /rememberVideoSelection\(storageKey, lesson\.id\)/)
    assert.match(navigation, /decideHistoryAction\(urlLesson, lesson\.id, hasUrlLessonParam\)/)
    assert.match(navigation, /if \(action === 'push'\) \{\s*router\.push\(buildLessonUrl\(courseId, lesson\.id\), \{ scroll: false \}\)/)
    assert.match(navigation, /else if \(action === 'replace'\) \{\s*router\.replace\(buildLessonUrl\(courseId, lesson\.id\), \{ scroll: false \}\)/)
    assert.doesNotMatch(navigation, /\b(?:setChoice|setSelected|setLesson)\b/)
  }
  assert.match(video, /if \(ready && video\) \{ event\.preventDefault\(\); choose\(video\) \}/)
  assert.match(video, /if \(!hasUrlLessonParam && !hasHydratedWithUrl\.current && selectedId != null\) \{\s*router\.replace\(buildLessonUrl\(courseId, selectedId, window\.location\.hash\), \{ scroll: false \}\)/)
})

test('hydration preserves a hash only when adding ?lesson= to a URL that has none', () => {
  const video = source('app/(learner)/_components/video-course.tsx')
  const hydration = video.match(
    /\/\/ On first hydration[\s\S]*?useEffect\(\(\) => \{([\s\S]*?)\n  \}, \[ready, hasUrlLessonParam, courseId, selectedId, router\]\)/
  )?.[1]
  assert.ok(hydration, 'the first-hydration effect must stay')
  // An existing ?lesson= (plus any hash) must skip the rewrite entirely.
  assert.match(hydration, /if \(!hasUrlLessonParam && !hasHydratedWithUrl\.current && selectedId != null\)/)
  // The only replace adds window.location.hash so a survey deep link survives.
  assert.equal(hydration.match(/router\.replace\(/g)?.length, 1)
  assert.match(hydration, /router\.replace\(buildLessonUrl\(courseId, selectedId, window\.location\.hash\), \{ scroll: false \}\)/)
  assert.doesNotMatch(hydration, /router\.push\(/)
})

test('empty course stays safe and returns its existing alert after all hooks', () => {
  const video = source('app/(learner)/_components/video-course.tsx')
  const emptyReturn = video.indexOf('if (!selected) return <Alert')
  assert.ok(emptyReturn > 0)
  const before = video.slice(0, emptyReturn)
  assert.match(before, /const selectedId = selected\?\.id/)
  assert.match(before, /const number = computeSelectedIndex\(available, selected\)/)
  assert.match(before, /const nextLesson = getNextLesson\(available, selected\)/)
  assert.doesNotMatch(before, /selected\.id/)
  assert.doesNotMatch(video.slice(emptyReturn), /\buse[A-Z]\w*\(/)
  assert.match(video, /if \(!selected\) return <Alert severity="info">עדיין אין סרטונים זמינים בקורס הזה\.<\/Alert>/)
})

test('auto-next records its starting lesson in handleEnded and cancels after selection changes', () => {
  const video = source('app/(learner)/_components/video-course.tsx')
  assert.match(video, /function handleEnded\(\) \{[\s\S]*?autoNextStartingLessonId\.current = selected\.id[\s\S]*?setAutoNext\(\{ lesson: nextLesson, deadline: plan\.deadline \}\)/)
  assert.match(video, /if \(!shouldAdvanceAutoNext\(selected, autoNextStartingLessonId\.current\)\) \{\s*setAutoNext\(null\)\s*autoNextStartingLessonId\.current = null\s*return/)
  assert.ok(video.indexOf('if (!shouldAdvanceAutoNext') < video.indexOf('if (autoNextReady'))
})
