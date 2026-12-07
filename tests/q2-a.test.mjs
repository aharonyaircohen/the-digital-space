import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createRequire } from 'node:module'
import { recordingAriaLabel } from '../progress/learner.ts'

const require = createRequire(import.meta.url)
const q2 = require('../ops/qa/q2-lesson-names.cjs')

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

function normalize(value) {
  return String(value)
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function visibleSequence({ index, title, duration, badge, current }) {
  const parts = [String(index), title]
  if (duration) parts.push(duration)
  if (badge === 'in_progress') parts.push('בצפייה')
  if (badge === 'new') parts.push('חדש')
  if (current) parts.push('שיעור נוכחי')
  return parts.join(' ')
}

const cases = [
  {
    name: 'current in-progress row with duration exposes whole visible sequence in DOM order',
    input: { title: 'Middle', badge: 'in_progress', duration: '2:05', options: { index: 1, current: true } },
    visible: { index: 1, title: 'Middle', duration: '2:05', badge: 'in_progress', current: true },
    completed: false,
  },
  {
    name: 'new row without duration exposes number, title and new badge',
    input: { title: 'First', badge: 'new', duration: null, options: { index: 2, current: false } },
    visible: { index: 2, title: 'First', duration: null, badge: 'new', current: false },
    completed: false,
  },
  {
    name: 'plain row with duration exposes number, title and duration only',
    input: { title: 'Last', badge: null, duration: '10:00', options: { index: 3, current: false } },
    visible: { index: 3, title: 'Last', duration: '10:00', badge: null, current: false },
    completed: false,
  },
  {
    name: 'completed current row keeps completion info after visible parts',
    input: { title: 'Intro', badge: 'completed', duration: '1:00', options: { index: 1, current: true } },
    visible: { index: 1, title: 'Intro', duration: '1:00', badge: 'completed', current: true },
    completed: true,
  },
  {
    name: 'completed row without duration keeps completion info after visible parts',
    input: { title: 'Done', badge: 'completed', duration: null, options: { index: 4, current: false } },
    visible: { index: 4, title: 'Done', duration: null, badge: 'completed', current: false },
    completed: true,
  },
  {
    name: 'in-progress row without duration exposes number, title and status',
    input: { title: 'Watch', badge: 'in_progress', duration: null, options: { index: 5, current: false } },
    visible: { index: 5, title: 'Watch', duration: null, badge: 'in_progress', current: false },
    completed: false,
  },
]

test('lesson row accessible name contains the whole visible sequence contiguously and retains completion info', () => {
  for (const row of cases) {
    const label = recordingAriaLabel(row.input.title, row.input.badge, row.input.duration, row.input.options)
    const normalizedLabel = normalize(label)
    const normalizedVisible = normalize(visibleSequence(row.visible))
    assert.ok(normalizedVisible.length > 0, `visible sequence must not be empty: ${row.name}`)
    const index = normalizedLabel.indexOf(normalizedVisible)
    assert.notEqual(
      index,
      -1,
      `${row.name}\nexpected visible sequence to appear contiguously\nvisible: ${normalizedVisible}\nlabel:   ${normalizedLabel}`,
    )
    if (row.completed) {
      const done = normalize('הושלם')
      const doneIndex = normalizedLabel.indexOf(done)
      assert.notEqual(doneIndex, -1, `${row.name}\nexpected completion info in label: ${normalizedLabel}`)
      assert.ok(doneIndex >= index + normalizedVisible.length, `${row.name}\nexpected completion info after visible parts\nlabel: ${normalizedLabel}`)
    } else {
      assert.doesNotMatch(normalizedLabel, /הושלם/u, `${row.name}\nunexpected completion info: ${normalizedLabel}`)
    }
  }
})

test('existing 3-arg recordingAriaLabel callers keep exact behavior', () => {
  assert.equal(recordingAriaLabel('נשימה', 'in_progress', '12:40'), 'נשימה, בצפייה, 12:40')
  assert.equal(recordingAriaLabel('נשימה', null, null), 'נשימה')
  assert.equal(recordingAriaLabel('נשימה', 'completed', '2:05'), 'נשימה, הושלם, 2:05')
})

test('video lesson list keeps literal DOM whitespace boundaries and one shared builder', () => {
  const video = source('app/(learner)/_components/video-course.tsx')
  // Literal whitespace text-node boundaries between visible flex children so axe
  // visible text does not concatenate (e.g. "1Middle2:05...").
  assert.match(video, /<LessonNumber index=\{index \+ 1\} \/>\{' '\}/)
  assert.match(video, /\{duration && <>\{' '\}<Typography component="span" variant="caption"/)
  assert.match(video, /\{badge === 'in_progress' && <>\{' '\}<Chip component="span" size="small" label=\{recordingStateLabel\(badge\)\} \/><\/>\}/)
  assert.match(video, /\{badge === 'new' && <>\{' '\}<Chip component="span" size="small" label=\{recordingStateLabel\(badge\)\} \/><\/>\}/)
  assert.match(video, /\{current && <>\{' '\}<Chip component="span" size="small" label="שיעור נוכחי" aria-hidden \/><\/>\}/)
  // Desktop and drawer reuse the same lessonList builder.
  assert.match(video, /\{lessonList\(false\)\}/)
  assert.match(video, /\{lessonList\(true\)\}/)
  // Row options are passed and the result is always used.
  assert.match(video, /recordingAriaLabel\(lesson\.title, badge, duration, \{ index: index \+ 1, current \}\)/)
  assert.match(video, /aria-label=\{ariaLabel\}/)
})

test('q2 evaluateRows FAILS when whole visible text is merged but accessible name is separated', () => {
  const rows = q2.evaluateRows([{
    index: 0,
    // Visible DOM text merged (no whitespace boundaries) — the bug this QA catches.
    visibleText: '1Middle2:05בצפייהשיעור נוכחי',
    accessibleName: '1 Middle 2:05, בצפייה, שיעור נוכחי',
    completed: false,
  }])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].ok, false)
  assert.ok(rows[0].problems.includes('accessible-name-does-not-contain-whole-visible-text'))
})

test('q2 evaluateRows FAILS when visible current chip exists but accessible name is missing it', () => {
  const rows = q2.evaluateRows([{
    index: 0,
    visibleText: '1 Middle 2:05 בצפייה שיעור נוכחי',
    accessibleName: '1 Middle 2:05, בצפייה',
    completed: false,
  }])
  assert.equal(rows[0].ok, false)
  assert.ok(rows[0].problems.includes('current-visible-but-missing-from-name'))
})

test('q2 evaluateRows FAILS when completed flag is true but accessible name is missing הושלם', () => {
  const rows = q2.evaluateRows([{
    index: 0,
    visibleText: '2 Intro 1:00',
    accessibleName: '2 Intro 1:00',
    completed: true,
  }])
  assert.equal(rows[0].ok, false)
  assert.ok(rows[0].problems.includes('completed-flag-but-missing-from-name'))
})

test('q2 evaluateRows PASSES for correct visible/current/completion row', () => {
  const rows = q2.evaluateRows([{
    index: 0,
    visibleText: '1 Middle 2:05 בצפייה שיעור נוכחי',
    accessibleName: '1 Middle 2:05, בצפייה, שיעור נוכחי, הושלם',
    completed: true,
  }])
  assert.equal(rows[0].ok, true)
  assert.deepEqual(rows[0].problems, [])
})

test('q2 guard: default prod skips without creating context/GET; isolated refuses TARGET not staging', async () => {
  const records = []
  const notes = []
  let newContextCalls = 0
  const browser = { newContext: async () => { newContextCalls++; throw new Error('must not create context') } }
  const common = { browser, email: 'e', password: 'p', outDir: '/tmp', record: (r) => records.push(r), note: (m) => notes.push(m), attachErrorCollectors: () => {} }

  // Default prod: skip, no context.
  const prod = await q2.runQ2LessonNames({ ...common, baseUrl: 'https://gameofcreation.tech', baseOrigin: 'https://gameofcreation.tech', target: 'prod', isolated: false })
  assert.equal(prod.skipped, true)
  assert.equal(newContextCalls, 0)
  assert.equal(records.at(-1).ok, true)
  assert.match(records.at(-1).detail, /skipped|not applicable/)

  // Isolated mode refuses TARGET not staging before navigation.
  const isolatedProd = await q2.runQ2LessonNames({ ...common, baseUrl: 'https://course-hub-private-preview.onrender.com', baseOrigin: 'https://course-hub-private-preview.onrender.com', target: 'prod', isolated: true })
  assert.equal(isolatedProd.skipped, undefined)
  assert.equal(newContextCalls, 0)
  assert.equal(records.at(-1).ok, false)
  assert.match(records.at(-1).detail, /requires TARGET=staging/)

  // Isolated mode refuses non-staging origin even if target says staging.
  const isolatedBadOrigin = await q2.runQ2LessonNames({ ...common, baseUrl: 'https://gameofcreation.tech', baseOrigin: 'https://gameofcreation.tech', target: 'staging', isolated: true })
  assert.equal(isolatedBadOrigin.skipped, undefined)
  assert.ok(isolatedBadOrigin.problems.length > 0)
  assert.equal(newContextCalls, 0)
  assert.equal(records.at(-1).ok, false)

  // Credentials in raw URL rejected (uses raw baseUrl, not stripped baseOriginArg).
  const creds = await q2.runQ2LessonNames({ ...common, baseUrl: 'https://user:pass@course-hub-private-preview.onrender.com', baseOrigin: 'https://course-hub-private-preview.onrender.com', target: 'staging', isolated: true })
  assert.equal(newContextCalls, 0)
  assert.equal(creds.problems[0], 'credentials in base URL')

  // HTTP loopback is explicitly permitted for the same isolated staging case.
  // The stub rejects at context creation, proving the origin guard allowed it
  // without opening a browser context or sending any request.
  await assert.rejects(q2.runQ2LessonNames({
    ...common, baseUrl: 'http://127.0.0.1:18963', target: 'staging', isolated: true,
  }), /must not create context/)
  assert.equal(newContextCalls, 1)
})

test('q2 exact origin and forbidden IDs (no prefix match)', () => {
  assert.throws(() => q2.assertAllowedBaseUrl('https://user:pass@course-hub-private-preview.onrender.com'), /credentials/)
  assert.throws(() => q2.assertAllowedBaseUrl('https://0.0.0.0:3000/'), /not allowed|0\.0\.0\.0/)
  assert.throws(() => q2.assertAllowedBaseUrl('https://gameofcreation.tech'), /not allowed/)
  assert.equal(q2.assertAllowedBaseUrl('https://course-hub-private-preview.onrender.com').origin, 'https://course-hub-private-preview.onrender.com')
  assert.equal(q2.assertAllowedBaseUrl('http://127.0.0.1:3000').origin, 'http://127.0.0.1:3000')
  assert.equal(q2.assertAllowedBaseUrl('http://localhost:3000').origin, 'http://localhost:3000')

  const base = 'https://course-hub-private-preview.onrender.com'
  // Exact forbidden IDs blocked.
  assert.equal(q2.isAllowedNavigation(base + '/learn/17530', base), false)
  assert.equal(q2.isAllowedNavigation(base + '/learn/17532', base), false)
  assert.equal(q2.isAllowedNavigation(base + '/learn/17530?lesson=1', base), false)
  assert.equal(q2.isForbiddenCourseUrl(new URL(base + '/learn/17532')), true)
  // Prefix must NOT be treated as forbidden (175300 is not 17530).
  assert.equal(q2.isForbiddenCourseUrl(new URL(base + '/learn/175300')), false)
  assert.equal(q2.isForbiddenCourseUrl(new URL(base + '/learn/175320')), false)
  assert.equal(q2.isAllowedNavigation(base + '/learn/175300', base), true)
  // Off-origin blocked.
  assert.equal(q2.isAllowedNavigation('https://evil.example/learn/1', base), false)
  // Normal learn path allowed.
  assert.equal(q2.isAllowedNavigation(base + '/learn/123', base), true)
})
