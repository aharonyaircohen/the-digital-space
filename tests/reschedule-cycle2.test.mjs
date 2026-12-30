import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {
  EXPECTED_EMAIL_KEYS, buildPlan, buildSchedule, canonicalJson,
  formatPlan, parseLessonMap, planHash, verifySavedPlan,
} from '../scripts/reschedule-cycle2/planner.mjs'
import {zonedParts, zonedOffsetMinutes, formatJerusalem} from '../scripts/reschedule-cycle2/time.mjs'
import {dbApply, dbDryRun} from '../scripts/reschedule-cycle2/db.mjs'
import {
  CODE_SOURCE_ALLOWLIST, applyReplacements, planCodeChanges,
} from '../scripts/reschedule-cycle2/code-plan.mjs'
import {buildPatch, unifiedDiff} from '../scripts/reschedule-cycle2/diff.mjs'
import {buildStandalone, readModuleSources} from '../scripts/reschedule-cycle2/standalone.mjs'
import {main, parseArgs} from '../scripts/reschedule-cycle2/cli.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const BASELINE_INPUT = {start: '2026-12-07', time: '21:00', intro: '2026-12-06 20:00'}
const FUTURE_INPUT = {start: '2027-01-04', time: '21:00', intro: '2027-01-03 20:00'}
const SUMMER_INPUT = {start: '2027-07-04', time: '21:00', intro: '2027-07-03 20:00'}
const NOW = new Date('2026-12-01T00:00:00.000Z')
const BASELINE = buildSchedule(BASELINE_INPUT)

const codeOf = fn => {
  try {
    fn()
  } catch (error) {
    return error.code
  }
  return null
}

async function repoSource(relative) {
  return readFile(path.join(ROOT, relative), 'utf8')
}

function baselineEmails() {
  let id = 101
  return EXPECTED_EMAIL_KEYS.map(key => {
    const row = {id: id++, key, trigger: key === 'welcome' ? 'enrollment' : 'scheduled', status: 'draft', send_at: null, send_until: null, not_before: null, requires_lesson_id: null}
    if (key === 'welcome') row.send_until = BASELINE.welcomeUntil
    else if (key === 'opening-survey') Object.assign(row, {send_at: BASELINE.opening.sendAt, send_until: BASELINE.opening.sendUntil})
    else if (key === 'closing-survey') Object.assign(row, {send_at: BASELINE.closing.sendAt, send_until: BASELINE.closing.sendUntil})
    else if (key.startsWith('day-')) {
      const index = Number(key.slice(4)) - 1
      row.send_at = BASELINE.dayMornings[index]
    } else if (key.startsWith('reminder-')) {
      const index = Number(key.slice(9)) - 1
      Object.assign(row, {send_at: BASELINE.reminders[index], send_until: BASELINE.evenings[index]})
    }
    return row
  })
}

function targetEmails(schedule = buildSchedule(FUTURE_INPUT)) {
  let id = 101
  return EXPECTED_EMAIL_KEYS.map(key => {
    const row = {id: id++, key, trigger: key === 'welcome' ? 'enrollment' : 'scheduled', status: 'draft', send_at: null, send_until: null, not_before: null, requires_lesson_id: null}
    if (key === 'welcome') row.send_until = schedule.welcomeUntil
    else if (key === 'opening-survey') Object.assign(row, {send_at: schedule.opening.sendAt, send_until: schedule.opening.sendUntil})
    else if (key === 'closing-survey') Object.assign(row, {send_at: schedule.closing.sendAt, send_until: schedule.closing.sendUntil})
    else if (key.startsWith('day-')) row.send_at = schedule.dayMornings[Number(key.slice(4)) - 1]
    else if (key.startsWith('reminder-')) {
      const index = Number(key.slice(9)) - 1
      Object.assign(row, {send_at: schedule.reminders[index], send_until: schedule.evenings[index]})
    }
    return row
  })
}

function snapshotFixture({course = {}, emails, lessons = [], surveyAfter = BASELINE.closing.sendAt} = {}) {
  return {
    course: {id: 42, slug: 'masa-banishima', survey_enabled: false, survey_closing_enabled: false, survey_required: false, survey_after_opens_at: surveyAfter, ...course},
    emails: emails ?? baselineEmails(),
    lessons,
  }
}

function mockClient({snapshot = snapshotFixture(), courseRows, existingRows, readOnly = 'on', extraColumns = ['publish_at', 'created_at', 'updated_at'], fail} = {}) {
  const queries = []
  const client = {
    queries,
    async query(text, params = []) {
      queries.push({text, params})
      const failure = fail?.(text, params)
      if (failure) throw failure
      if (text.startsWith('BEGIN')) return {rows: []}
      if (text === 'SHOW transaction_read_only') return {rows: [{transaction_read_only: readOnly}]}
      if (text === 'ROLLBACK' || text === 'COMMIT') return {rows: []}
      if (text.includes('information_schema.columns')) return {rows: extraColumns.map(column_name => ({column_name}))}
      if (text.includes('SELECT id FROM courses WHERE slug=')) {
        return {rows: existingRows ?? [{id: snapshot.course.id}]}
      }
      if (text.includes('SELECT id FROM courses WHERE slug=')) return {rows: existingRows ?? [{id: snapshot.course.id}]}
      if (text.includes('FROM courses WHERE slug=')) {
        return {rows: courseRows ?? [snapshot.course]}
      }
      if (text.includes('FROM courses WHERE id=')) {
        return {rows: courseRows ?? [snapshot.course]}
      }
      if (text.includes('FROM course_emails')) return {rows: snapshot.emails}
      if (text.includes('FROM lessons')) return {rows: snapshot.lessons}
      if (text.startsWith('UPDATE ')) return {rowCount: 1}
      throw new Error('unexpected synthetic query')
    },
  }
  return client
}

function planFor(input = FUTURE_INPUT, options = {}, snapshot = snapshotFixture()) {
  return buildPlan({input, options, snapshot})
}

// ---------------------------------------------------------------------------
// Time, DST and the schedule rules
// ---------------------------------------------------------------------------

test('baseline schedule reproduces the current seed instants', () => {
  const seed = {
    opening: '2026-12-07T10:00:00.000Z', openingUntil: '2026-12-13T19:00:00.000Z',
    day1: '2026-12-08T06:00:00.000Z', day7: '2026-12-14T06:00:00.000Z',
    reminder1: '2026-12-07T18:30:00.000Z', reminder7Until: '2026-12-13T19:00:00.000Z',
    closing: '2026-12-14T10:00:00.000Z', closingUntil: '2026-12-21T10:00:00.000Z',
    welcome: '2026-12-14T21:00:00.000Z', introCutoff: '2026-12-06T20:00:00.000Z',
  }
  assert.equal(BASELINE.opening.sendAt, seed.opening)
  assert.equal(BASELINE.opening.sendUntil, seed.openingUntil)
  assert.equal(BASELINE.dayMornings[0], seed.day1)
  assert.equal(BASELINE.dayMornings[6], seed.day7)
  assert.equal(BASELINE.reminders[0], seed.reminder1)
  assert.equal(BASELINE.evenings[6], seed.reminder7Until)
  assert.equal(BASELINE.closing.sendAt, seed.closing)
  assert.equal(BASELINE.closing.sendUntil, seed.closingUntil)
  assert.equal(BASELINE.welcomeUntil, seed.welcome)
  assert.equal(BASELINE.introCutoff, seed.introCutoff)
  assert.equal(BASELINE.surveyAfterOpensAt, seed.closing)
})

test('schedule building is deterministic and uses Jerusalem wall time', () => {
  assert.deepEqual(buildSchedule(BASELINE_INPUT), buildSchedule(BASELINE_INPUT))
  assert.equal(zonedParts(BASELINE.evenings[0]).time, '21:00')
  assert.equal(zonedParts(BASELINE.dayMornings[0]).time, '08:00')
})

test('summer schedule stays at the input wall time with UTC+3', () => {
  const schedule = buildSchedule({start: '2027-07-04', time: '21:00', intro: '2027-07-03 20:00'})
  for (const evening of schedule.evenings) {
    assert.equal(zonedParts(evening).time, '21:00')
    assert.equal(zonedOffsetMinutes(evening), 180)
  }
  for (const morning of schedule.dayMornings) assert.equal(zonedParts(morning).time, '08:00')
})

test('spring DST crossing preserves wall times and 30 elapsed reminder minutes', () => {
  const schedule = buildSchedule({start: '2027-03-24', time: '21:00', intro: '2027-03-23 20:00'})
  for (const evening of schedule.evenings) assert.equal(zonedParts(evening).time, '21:00')
  const offsets = new Set(schedule.evenings.map(value => zonedOffsetMinutes(value)))
  assert.deepEqual([...offsets].sort(), [120, 180], 'the seven evenings cross spring-forward')
  for (let index = 0; index < 7; index++) {
    assert.equal(new Date(schedule.evenings[index]).getTime() - new Date(schedule.reminders[index]).getTime(), 30 * 60_000)
  }
})

test('autumn DST crossing preserves wall times', () => {
  const schedule = buildSchedule({start: '2027-10-27', time: '21:00', intro: '2027-10-26 20:00'})
  for (const evening of schedule.evenings) assert.equal(zonedParts(evening).time, '21:00')
  const offsets = new Set(schedule.evenings.map(value => zonedOffsetMinutes(value)))
  assert.deepEqual([...offsets].sort(), [120, 180])
})

test('invalid dates and times are rejected', () => {
  assert.equal(codeOf(() => buildSchedule({start: '2027-02-30', time: '21:00', intro: '2027-02-28 20:00'})), 'INVALID_DATE')
  assert.equal(codeOf(() => buildSchedule({start: '2027-01-01', time: '24:00', intro: '2026-12-31 20:00'})), 'INVALID_TIME')
  assert.equal(codeOf(() => buildSchedule({start: '2027-01-01', time: '21:00', intro: 'not-a-date'})), 'INVALID_INTRO')
})

test('DST gap and ambiguous wall times are rejected', () => {
  assert.equal(codeOf(() => buildSchedule({start: '2027-03-26', time: '02:30', intro: '2027-03-25 20:00'})), 'WALL_TIME_GAP')
  assert.equal(codeOf(() => buildSchedule({start: '2027-10-29', time: '01:30', intro: '2027-10-28 20:00'})), 'WALL_TIME_AMBIGUOUS')
  assert.equal(codeOf(() => buildSchedule({start: '2027-03-23', time: '21:00', intro: '2027-03-26 02:30'})), 'WALL_TIME_GAP')
  assert.equal(codeOf(() => buildSchedule({start: '2027-10-27', time: '21:00', intro: '2027-10-31 01:30'})), 'WALL_TIME_AMBIGUOUS')
})

test('month and year rollover keep seven consecutive calendar evenings', () => {
  const month = buildSchedule({start: '2027-01-28', time: '21:00', intro: '2027-01-27 20:00'})
  assert.deepEqual(month.evenings.map(value => zonedParts(value).date), ['2027-01-28', '2027-01-29', '2027-01-30', '2027-01-31', '2027-02-01', '2027-02-02', '2027-02-03'])
  assert.equal(zonedParts(month.closing.sendAt).date, '2027-02-04')
  assert.equal(zonedParts(month.closing.sendUntil).date, '2027-02-11')
  const year = buildSchedule({start: '2027-12-28', time: '21:00', intro: '2027-12-27 20:00'})
  assert.equal(zonedParts(year.evenings[6]).date, '2028-01-03')
  assert.equal(zonedParts(year.closing.sendUntil).date, '2028-01-11')
})

test('welcome deadline follows the actual seed rule, not evening7+2h', () => {
  assert.equal(BASELINE.welcomeUntil, '2026-12-14T21:00:00.000Z')
  assert.equal(zonedParts(BASELINE.welcomeUntil).time, '23:00')
  assert.equal(zonedParts(BASELINE.welcomeUntil).date, zonedParts(BASELINE.dayMornings[6]).date)
  assert.notEqual(BASELINE.welcomeUntil, new Date(new Date(BASELINE.evenings[6]).getTime() + 2 * 3_600_000).toISOString())
  const late = buildSchedule({start: '2026-12-07', time: '19:00', intro: '2026-12-06 20:00'})
  assert.equal(late.welcomeUntil, '2026-12-14T21:00:00.000Z', '23:00 wall time does not follow the evening time')
  assert.notEqual(late.welcomeUntil, new Date(new Date(late.evenings[6]).getTime() + 2 * 3_600_000).toISOString())
})

// ---------------------------------------------------------------------------
// Plan building, hash and findings
// ---------------------------------------------------------------------------

test('the plan has all 17 templates, a stable hash and opt-ins in the hash', () => {
  const plan = planFor()
  assert.equal(plan.templates.length, 17)
  assert.equal(plan.hash, planFor().hash)
  const survey = planFor(FUTURE_INPUT, {requireSurvey: true})
  assert.notEqual(survey.hash, plan.hash, '--require-survey changes the hash')
  const linked = planFor(FUTURE_INPUT, {linkLessons: true, lessonMap: {'day-1': 7}}, snapshotFixture({lessons: [{id: 7, course_id: 42, state: 'published', position: 10, publish_at: '2026-12-08T06:00:00.000Z'}]}))
  assert.notEqual(linked.hash, plan.hash, 'lesson opt-ins change the hash')
  assert.equal(planHash(plan), plan.hash)
})

test('missing and extra email keys are findings, and missing keys block apply', () => {
  const missing = baselineEmails().filter(row => row.key !== 'closing-survey')
  const plan = planFor(FUTURE_INPUT, {}, snapshotFixture({emails: missing}))
  assert.equal(plan.blocked, true)
  assert.ok(plan.findings.some(finding => finding.code === 'EMAIL_MISSING' && finding.message.includes('closing-survey')))
  const extra = [...baselineEmails(), {id: 999, key: 'promo', trigger: 'scheduled', status: 'draft', send_at: null, send_until: null, not_before: null, requires_lesson_id: null}]
  const withExtra = planFor(FUTURE_INPUT, {}, snapshotFixture({emails: extra}))
  assert.ok(withExtra.findings.some(finding => finding.code === 'EMAIL_EXTRA' && finding.message.includes('promo')))
})

test('day send_until is cleared to preserve the 12-hour default window', () => {
  const emails = baselineEmails()
  const day1 = emails.find(row => row.key === 'day-1')
  day1.send_until = '2026-12-08T20:00:00.000Z'
  const plan = planFor(FUTURE_INPUT, {}, snapshotFixture({emails}))
  const step = plan.steps.find(item => item.name === 'email:day-1:send_until')
  assert.deepEqual([step.old, step.new], ['2026-12-08T20:00:00.000Z', null])
})

test('welcome send_at stays null and not_before shifts from the baseline wall date', () => {
  const emails = baselineEmails()
  const welcome = emails.find(row => row.key === 'welcome')
  welcome.not_before = '2026-12-05T10:00:00.000Z'
  const plan = planFor(FUTURE_INPUT, {}, snapshotFixture({emails}))
  assert.equal(plan.steps.some(step => step.name === 'email:welcome:send_at'), false)
  const step = plan.steps.find(item => item.name === 'email:welcome:not_before')
  assert.equal(zonedParts(step.new).time, '12:00')
  assert.equal(zonedParts(step.new).date, '2027-01-02')
  assert.ok(plan.findings.some(finding => finding.code === 'NOT_BEFORE_SHIFTED'))
})

test('survey_after_opens_at follows the closing send time', () => {
  const plan = planFor()
  const step = plan.steps.find(item => item.name === 'course:survey-after-opens-at')
  assert.equal(step.new, plan.schedule.closing.sendAt)
})

test('#172 reports every unlinked day-N with an exact later command', () => {
  const plan = planFor()
  const missing = plan.findings.filter(finding => finding.code === 'DAY_LESSON_MISSING')
  assert.equal(missing.length, 7)
  assert.match(missing[0].message, /^no lesson yet for day-1: link after recording 1$/)
  assert.match(missing[0].command, /--link-lessons --lesson-map 'day-1:<lessonId>,day-2:<lessonId>,.*day-7:<lessonId>'/)
  assert.match(missing[0].command, /--start 2027-01-04 --time 21:00 --intro '2027-01-03 20:00'/)
  assert.doesNotMatch(missing[0].command, /lesson title|recording title/)
})

test('#173 is always reported and only proposes a step behind --require-survey', () => {
  const gated = planFor()
  assert.ok(gated.findings.some(finding => finding.code === 'SURVEY_REQUIRED_GATED'))
  assert.equal(gated.steps.some(step => step.column === 'survey_required'), false)
  const opted = planFor(FUTURE_INPUT, {requireSurvey: true})
  assert.ok(opted.findings.some(finding => finding.code === 'SURVEY_REQUIRED_STEP'))
  assert.ok(opted.steps.some(step => step.name === 'course:require-survey' && step.new === true))
  const already = planFor(FUTURE_INPUT, {requireSurvey: true}, snapshotFixture({course: {survey_required: true}}))
  assert.equal(already.steps.some(step => step.column === 'survey_required'), false)
  assert.ok(already.findings.some(finding => finding.code === 'SURVEY_REQUIRED_UNCHANGED'))
})

test('lesson map validates existence, course, publication and release before the day deadline', () => {
  const lesson = {id: 7, course_id: 42, state: 'published', position: 10, publish_at: '2026-12-08T06:00:00.000Z'}
  const plan = planFor(FUTURE_INPUT, {linkLessons: true, lessonMap: parseLessonMap('day-1:7')}, snapshotFixture({lessons: [lesson]}))
  assert.ok(plan.steps.some(step => step.name === 'link-lesson:day-1' && step.old === null && step.new === 7))
  assert.equal(codeOf(() => planFor(FUTURE_INPUT, {linkLessons: true, lessonMap: {'day-1': 8}}, snapshotFixture({lessons: [lesson]}))), 'LESSON_NOT_FOUND')
  assert.equal(codeOf(() => planFor(FUTURE_INPUT, {linkLessons: true, lessonMap: {'day-1': 7}}, snapshotFixture({lessons: [{...lesson, state: 'draft'}]}))), 'LESSON_NOT_PUBLISHED')
  assert.equal(codeOf(() => planFor(FUTURE_INPUT, {linkLessons: true, lessonMap: {'day-1': 7}}, snapshotFixture({lessons: [{...lesson, publish_at: '2029-01-01T00:00:00.000Z'}]}))), 'LESSON_NOT_RELEASED')
  const linked = baselineEmails()
  linked.find(row => row.key === 'day-1').requires_lesson_id = 9
  assert.equal(codeOf(() => planFor(FUTURE_INPUT, {linkLessons: true, lessonMap: {'day-1': 7}}, snapshotFixture({emails: linked, lessons: [lesson]}))), 'LESSON_LINK_CONFLICT')
})

test('lesson publish_at shifts by the same calendar offset and null stays null', () => {
  const lessons = [
    {id: 7, course_id: 42, state: 'published', position: 10, publish_at: '2026-12-10T08:00:00.000Z'}, // 10:00 Jerusalem (UTC+2)
    {id: 8, course_id: 42, state: 'draft', position: 20, publish_at: null},
  ]
  const plan = planFor(FUTURE_INPUT, {}, snapshotFixture({lessons}))
  const step = plan.steps.find(item => item.name === 'lesson:7:publish_at')
  assert.equal(zonedParts(step.new).date, '2027-01-07')
  assert.equal(zonedParts(step.new).time, '10:00')
  assert.equal(zonedParts(step.new).second, 0)
  assert.equal(new Date(step.new).getUTCMilliseconds(), 0)
  assert.ok(plan.findings.some(finding => finding.code === 'LESSON_PUBLISH_AT_NULL' && finding.message.includes('lesson 8')))
  assert.equal(plan.steps.some(item => item.name === 'lesson:8:publish_at'), false)
})

test('excluded course ids are refused', () => {
  assert.equal(codeOf(() => planFor(FUTURE_INPUT, {}, snapshotFixture({course: {id: 17530}}))), 'COURSE_EXCLUDED')
})

test('plan formatting avoids lesson titles and includes counts and changes', () => {
  const text = formatPlan(planFor()).join('\n')
  assert.match(text, /course masa-banishima id=42/)
  assert.match(text, /rows courses=1 course_emails=17 lessons=0/)
  assert.match(text, /N1-PLAN-DONE blocked=false/)
  assert.doesNotMatch(text, /lesson title|recording title/)
})

// ---------------------------------------------------------------------------
// Saved-plan verification
// ---------------------------------------------------------------------------

test('saved-plan verification enforces confirm, hash, tamper and future-only gates', () => {
  const plan = planFor()
  assert.equal(codeOf(() => verifySavedPlan(plan, {confirm: 'wrong', now: NOW})), 'CONFIRM_MISMATCH')
  const hashBroken = structuredClone(plan)
  hashBroken.steps[0].new = '2099-01-01T00:00:00.000Z'
  assert.equal(codeOf(() => verifySavedPlan(hashBroken, {confirm: plan.hash, now: NOW})), 'PLAN_HASH_MISMATCH')
  hashBroken.hash = planHash(hashBroken)
  assert.equal(codeOf(() => verifySavedPlan(hashBroken, {confirm: hashBroken.hash, now: NOW})), 'PLAN_TAMPERED')
  assert.equal(codeOf(() => verifySavedPlan(plan, {confirm: plan.hash, now: new Date('2028-01-01T00:00:00.000Z')})), 'PAST_SCHEDULE')
  assert.equal(verifySavedPlan(plan, {confirm: plan.hash, now: NOW}).hash, plan.hash)
})

test('a malicious plan cannot target excluded course 17530 or 17532', () => {
  const plan = structuredClone(planFor())
  plan.snapshot.course.id = 17530
  plan.hash = planHash(plan)
  assert.equal(codeOf(() => verifySavedPlan(plan, {confirm: plan.hash, now: NOW})), 'COURSE_EXCLUDED')
  plan.snapshot.course.id = 17532
  plan.hash = planHash(plan)
  assert.equal(codeOf(() => verifySavedPlan(plan, {confirm: plan.hash, now: NOW})), 'COURSE_EXCLUDED')
})

test('plan JSON round-trip keeps the hash and is deterministic', () => {
  const plan = planFor()
  const roundTrip = JSON.parse(JSON.stringify(plan))
  assert.equal(planHash(roundTrip), plan.hash)
  assert.equal(canonicalJson(roundTrip), canonicalJson(plan))
})

// ---------------------------------------------------------------------------
// Read-only database dry run
// ---------------------------------------------------------------------------

test('dry run is a read-only repeatable-read transaction that always rolls back', async () => {
  const client = mockClient()
  const {plan, doneLine} = await dbDryRun({client, input: FUTURE_INPUT, options: {}})
  assert.equal(plan.templates.length, 17)
  assert.equal(doneLine, 'N1-DRYRUN-DONE readOnly=true rolledBack=true')
  const texts = client.queries.map(query => query.text)
  assert.equal(texts[0], 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  assert.ok(texts.includes('SHOW transaction_read_only'))
  assert.equal(texts.at(-1), 'ROLLBACK')
  for (const text of texts.slice(1, -1)) assert.match(text, /^(SELECT|SHOW)\b/)
  for (const text of texts) assert.doesNotMatch(text, /SELECT\s+\*/i)
})

test('dry-run projection never selects PII or template bodies', async () => {
  const client = mockClient()
  await dbDryRun({client, input: FUTURE_INPUT, options: {}})
  const text = client.queries.map(query => query.text).join('\n')
  for (const forbidden of ['title', 'body', 'name', 'email', 'user', 'payment', 'consent', 'answer', 'recipient']) {
    const projection = text.split('\n').filter(line => /SELECT/.test(line)).join('\n')
    assert.doesNotMatch(projection, new RegExp(`\\b${forbidden}\\b`, 'i'), forbidden)
  }
  assert.match(text, /survey_after_opens_at/)
  assert.match(text, /requires_lesson_id/)
})

test('dry run rolls back and reports a sanitized error when a query fails', async () => {
  const client = mockClient({fail: text => text.includes('FROM course_emails') ? new Error('postgres://user:secret@host/db') : null})
  await assert.rejects(() => dbDryRun({client, input: FUTURE_INPUT, options: {}}), error => error.code === 'DB_QUERY_FAILED')
  assert.equal(client.queries.at(-1).text, 'ROLLBACK')
  assert.equal(client.queries.some(query => query.text === 'COMMIT'), false)
})

test('dry run refuses a transaction that is not read-only', async () => {
  const client = mockClient({readOnly: 'off'})
  await assert.rejects(() => dbDryRun({client, input: FUTURE_INPUT, options: {}}), error => error.code === 'DB_NOT_READ_ONLY')
  assert.equal(client.queries.at(-1).text, 'ROLLBACK')
})

test('dry run fails on ambiguous or excluded courses', async () => {
  const ambiguous = mockClient({courseRows: [{id: 1, slug: 'masa-banishima'}, {id: 2, slug: 'masa-banishima'}]})
  await assert.rejects(() => dbDryRun({client: ambiguous, input: FUTURE_INPUT, options: {}}), error => error.code === 'COURSE_AMBIGUOUS')
  const excluded = mockClient({courseRows: [], existingRows: [{id: 17530}]})
  await assert.rejects(() => dbDryRun({client: excluded, input: FUTURE_INPUT, options: {}}), error => error.code === 'COURSE_EXCLUDED')
})

// ---------------------------------------------------------------------------
// Apply: gates, locks, stale snapshots, updates
// ---------------------------------------------------------------------------

test('apply is refused without the environment gate and never opens a transaction', async () => {
  const plan = planFor()
  const client = mockClient()
  await assert.rejects(() => dbApply({client, plan, confirm: plan.hash, allowApply: 'no', now: NOW}), error => error.code === 'APPLY_NOT_ALLOWED')
  assert.equal(client.queries.length, 0)
})

test('apply gates on confirm and hash before any database work', async () => {
  const plan = planFor()
  const client = mockClient()
  await assert.rejects(() => dbApply({client, plan, confirm: 'wrong', allowApply: 'yes', now: NOW}), error => error.code === 'CONFIRM_MISMATCH')
  const broken = structuredClone(plan)
  broken.steps[0].new = '2099-01-01T00:00:00.000Z'
  await assert.rejects(() => dbApply({client, plan: broken, confirm: plan.hash, allowApply: 'yes', now: NOW}), error => error.code === 'PLAN_HASH_MISMATCH')
  assert.equal(client.queries.length, 0)
})

test('apply commits allowlisted timestamp updates and never writes content or flags', async () => {
  const snapshot = snapshotFixture()
  const plan = planFor(FUTURE_INPUT, {requireSurvey: true}, snapshot)
  const client = mockClient({snapshot})
  const result = await dbApply({client, plan, confirm: plan.hash, allowApply: 'yes', now: NOW})
  assert.equal(result.updated > 0, true)
  assert.equal(result.noOp, false)
  const texts = client.queries.map(query => query.text)
  assert.equal(texts[0], 'BEGIN')
  assert.equal(texts.at(-1), 'COMMIT')
  assert.equal(texts.includes('ROLLBACK'), false)
  assert.ok(texts.some(text => /FROM courses WHERE id=\$1 FOR UPDATE/.test(text)))
  assert.ok(texts.some(text => /FROM course_emails WHERE course_id=\$1 ORDER BY key, id FOR UPDATE/.test(text)))
  assert.ok(texts.some(text => /FROM lessons WHERE course_id=\$1 ORDER BY position, id FOR UPDATE/.test(text)))
  for (const text of texts.filter(value => value.startsWith('UPDATE'))) {
    assert.doesNotMatch(text, /\b(body|title|trigger|status|survey_enabled|survey_closing_enabled)\b/)
  }
  assert.ok(texts.some(text => text.startsWith('UPDATE courses SET ') && /\bsurvey_required=/.test(text) && /\bsurvey_after_opens_at=/.test(text)))
})

test('apply refuses stale values, flags, links and lesson state without partial writes', async () => {
  const cases = [
    snapshot => { snapshot.emails.find(row => row.key === 'opening-survey').send_at = '2026-12-07T11:00:00.000Z' },
    snapshot => { snapshot.course.survey_enabled = true },
    snapshot => { snapshot.emails.find(row => row.key === 'day-1').requires_lesson_id = 999 },
    snapshot => { snapshot.lessons = [{id: 7, course_id: 42, state: 'published', position: 10, publish_at: '2026-12-10T09:00:00.000Z'}] },
    snapshot => { snapshot.lessons = [{id: 7, course_id: 42, state: 'draft', position: 10, publish_at: '2026-12-10T08:00:00.000Z'}] },
  ]
  for (const mutate of cases) {
    const saved = snapshotFixture({lessons: [{id: 7, course_id: 42, state: 'published', position: 10, publish_at: '2026-12-10T08:00:00.000Z'}]})
    const plan = planFor(FUTURE_INPUT, {}, saved)
    const current = structuredClone(saved)
    mutate(current)
    const client = mockClient({snapshot: current})
    await assert.rejects(() => dbApply({client, plan, confirm: plan.hash, allowApply: 'yes', now: NOW}), error => error.code === 'STALE_VALUES')
    assert.equal(client.queries.some(query => query.text.startsWith('UPDATE')), false)
    assert.equal(client.queries.at(-1).text, 'ROLLBACK')
  }
})

test('apply refuses missing or extra rows and a wrong locked course', async () => {
  const saved = snapshotFixture()
  const plan = planFor(FUTURE_INPUT, {}, saved)
  const missing = structuredClone(saved)
  missing.emails = missing.emails.slice(1)
  await assert.rejects(() => dbApply({client: mockClient({snapshot: missing}), plan, confirm: plan.hash, allowApply: 'yes', now: NOW}), error => error.code === 'SNAPSHOT_MISSING_ROWS')
  const extra = structuredClone(saved)
  extra.emails.push({id: 999, key: 'promo', trigger: 'scheduled', status: 'draft', send_at: null, send_until: null, not_before: null, requires_lesson_id: null})
  await assert.rejects(() => dbApply({client: mockClient({snapshot: extra}), plan, confirm: plan.hash, allowApply: 'yes', now: NOW}), error => error.code === 'SNAPSHOT_EXTRA_ROWS')
  const wrong = {...saved.course, id: 43}
  await assert.rejects(() => dbApply({client: mockClient({snapshot: saved, courseRows: [wrong]}), plan, confirm: plan.hash, allowApply: 'yes', now: NOW}), error => error.code === 'WRONG_COURSE')
})

test('apply rolls back when an update fails and never commits', async () => {
  const snapshot = snapshotFixture()
  const plan = planFor(FUTURE_INPUT, {}, snapshot)
  const client = mockClient({snapshot, fail: text => text.startsWith('UPDATE') ? new Error('synthetic update failure postgres://secret') : null})
  await assert.rejects(() => dbApply({client, plan, confirm: plan.hash, allowApply: 'yes', now: NOW}), error => error.code === 'DB_QUERY_FAILED')
  assert.equal(client.queries.at(-1).text, 'ROLLBACK')
  assert.equal(client.queries.some(query => query.text === 'COMMIT'), false)
})

test('apply of an already-satisfied plan commits as a no-op without updates', async () => {
  const target = buildSchedule(FUTURE_INPUT)
  const snapshot = snapshotFixture({emails: targetEmails(target), surveyAfter: target.closing.sendAt})
  const plan = planFor(FUTURE_INPUT, {}, snapshot)
  assert.equal(plan.steps.length, 0)
  const client = mockClient({snapshot})
  const result = await dbApply({client, plan, confirm: plan.hash, allowApply: 'yes', now: NOW})
  assert.deepEqual([result.updated, result.noOp], [0, true])
  assert.equal(client.queries.some(query => query.text.startsWith('UPDATE')), false)
  assert.equal(client.queries.at(-1).text, 'COMMIT')
})

test('apply refuses a past schedule before opening a transaction', async () => {
  const plan = planFor()
  const client = mockClient()
  await assert.rejects(() => dbApply({client, plan, confirm: plan.hash, allowApply: 'yes', now: new Date('2028-01-01T00:00:00.000Z')}), error => error.code === 'PAST_SCHEDULE')
  assert.equal(client.queries.length, 0)
})

// ---------------------------------------------------------------------------
// Code artifact
// ---------------------------------------------------------------------------

async function realCodeSources() {
  const sources = {}
  for (const relative of CODE_SOURCE_ALLOWLIST) sources[relative] = await repoSource(relative)
  return sources
}

// Immutable seed baseline: the live repo sources may legitimately hold a generated
// schedule, so planner assertions about the original seed must not read them.
function baselineCodeSources() {
  const emails = [
    "import { israelWinter } from './schedule.ts'",
    "export const masaSurveyAfterOpensAt = israelWinter('2026-12-14', '12:00')",
    "const sessionDays = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']",
    "const recordingDays = ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14']",
    "const course = {ctaLabel: 'כניסה לקורס', ctaUrl: '{{courseUrl}}'}",
    'export const masaCycle2Emails = [',
    "  {key: 'welcome', title: 'ברוכים הבאים (מיד אחרי הרשמה)', trigger: 'enrollment', sendUntil: israelWinter('2026-12-14', '23:00'),",
    "    subject: 'welcome',",
    '    body: `מיום שני 7.12 עד 13.12, בשעה 21:00; ב-6.12 בשעה 20:00; נתראה הערב ב-21:00!; בעוד חצי שעה, ב-21:00, מתחילים`},',
    "  {key: 'opening-survey', title: 'שאלון פתיחה (7.12 12:00)', trigger: 'scheduled',",
    "    sendAt: israelWinter('2026-12-07', '12:00'), sendUntil: israelWinter('2026-12-13', '21:00'),",
    "    subject: 'opening',",
    '    body: `המפגש הראשון הוא ביום שני, 7.12, בשעה 21:00.`},',
    '  ...recordingDays.map((day, index) => ({',
    '    key: `day-${index + 1}`, title: `יום ${index + 1}: הקלטה (${day.slice(8, 10)}.12 08:00)`, trigger: \'scheduled\',',
    "    sendAt: israelWinter(day, '08:00'),",
    "    subject: 'day', body: 'day body', ...course,",
    '  })),',
    '  ...sessionDays.map((day, index) => ({',
    '    key: `reminder-${index + 1}`, title: `תזכורת מפגש ${index + 1} (${day.slice(8, 10)}.12 20:30)`, trigger: \'scheduled\',',
    "    sendAt: israelWinter(day, '20:30'), sendUntil: israelWinter(day, '21:00'),",
    "    subject: 'reminder', body: 'reminder body',",
    '  })),',
    "  {key: 'closing-survey', title: 'שאלון סיום (14.12 12:00)', trigger: 'scheduled',",
    "    sendAt: israelWinter('2026-12-14', '12:00'), sendUntil: israelWinter('2026-12-21', '12:00'),",
    "    subject: 'closing', body: 'closing body'},",
    ']',
    '',
  ].join('\n')
  const surveys = [
    "import { israelWinter } from '../emails/schedule.ts'",
    "export const masaSurveyAfterOpensAt = israelWinter('2026-12-14', '12:00')",
    'export const masaOpeningQuestions = []',
    '',
  ].join('\n')
  const schedule = [
    'export function israelWinter(date: string, time: string) {',
    '  return new Date(`${date}T${time}:00+02:00`)',
    '}',
    '',
  ].join('\n')
  const site = [
    '// Israel standard time (UTC+2) applies throughout December 2026.',
    "export const introEveningCutoff = new Date('2026-12-06T22:00:00+02:00')",
    '',
  ].join('\n')
  const readiness = [
    '// T14 readiness copy: timing pins are injected by the reschedule planner.',
    'const EXPECTED_TIMES = {',
    "  'welcome': {deadline: new Date('2026-12-14T21:00:00Z')}",
    '}',
    'for (let i = 1; i <= 7; i++) {',
    '  EXPECTED_TIMES[`day-${i}`] = oldTime(i)',
    '}',
    '// KEEP: unrelated readiness assertion survives every replan.',
    "export const readinessLabel = 'T14'",
    "export const introCutoffNote = '6.12 20:00 Israel time'",
    '',
  ].join('\n')
  return {
    'emails/masa-cycle2.ts': emails,
    'surveys/masa-cycle2.ts': surveys,
    'emails/schedule.ts': schedule,
    'landing/site.ts': site,
    'ops/t14-readiness.mjs': readiness,
  }
}

function titleAndBody(source) {
  return {
    titles: [...source.matchAll(/title:\s*(`[^`]*`|'[^']*')/g)].map(match => match[1]),
    bodies: [...source.matchAll(/body:\s*(`[\s\S]*?`)/g)].map(match => match[1]),
  }
}

test('code planning is deterministic and every replacement points at its exact line', async () => {
  const sources = await realCodeSources()
  const first = planCodeChanges({sources, input: FUTURE_INPUT})
  const second = planCodeChanges({sources, input: FUTURE_INPUT})
  assert.equal(first.fingerprint, second.fingerprint)
  for (const file of first.files) {
    const lines = sources[file.path].split('\n')
    for (const replacement of file.replacements) {
      assert.equal(lines[replacement.line - 1], replacement.oldText, `${file.path}:${replacement.line}`)
      assert.notEqual(replacement.oldText, replacement.newText)
    }
  }
})

test('code planning uses explicit UTC Dates and never edits titles or bodies', async () => {
  const sources = baselineCodeSources()
  const report = planCodeChanges({sources, input: SUMMER_INPUT})
  const masa = report.files.find(file => file.path === 'emails/masa-cycle2.ts')
  assert.ok(masa.replacements.length > 0)
  const patched = applyReplacements(sources['emails/masa-cycle2.ts'], masa.replacements)
  const original = titleAndBody(sources['emails/masa-cycle2.ts'])
  assert.deepEqual(titleAndBody(patched), original)
  const generated = masa.replacements.map(replacement => replacement.newText).join('\n')
  assert.match(generated, /new Date\('2027-07-\d{2}T\d{2}:\d{2}:00\.000Z'\)/)
  assert.match(generated, /new Date\(n1DaySendAt\[index\]\)/)
  assert.match(generated, /const n1DaySendAt = \['2027-/)
  assert.equal(masa.replacements.some(replacement => /israelWinter/.test(replacement.newText) && /n1/.test(replacement.newText)), false)
  assert.doesNotMatch(patched, /\bisraelWinter\(/)
})

test('code planning proposes date-bearing titles and body times for approval only', async () => {
  const sources = baselineCodeSources()
  const report = planCodeChanges({sources, input: SUMMER_INPUT})
  const masa = report.files.find(file => file.path === 'emails/masa-cycle2.ts')
  assert.ok(masa.approvals.some(approval => approval.kind === 'title'))
  assert.ok(masa.approvals.some(approval => approval.kind === 'body'))
  for (const approval of masa.approvals) {
    assert.equal(approval.requires, 'Aharon text approval')
    assert.notEqual(approval.oldText, approval.proposedText)
  }
  assert.ok(masa.approvals.some(approval => approval.proposedText.includes('מיום') && approval.proposedText.includes('4.7')))
})

test('baseline code plan keeps the current calendar dates', async () => {
  const sources = baselineCodeSources()
  const report = planCodeChanges({sources, input: BASELINE_INPUT})
  const masa = report.files.find(file => file.path === 'emails/masa-cycle2.ts')
  assert.equal(masa.replacements.some(replacement => replacement.oldText.startsWith('const sessionDays')), false)
  assert.equal(masa.replacements.some(replacement => replacement.oldText.startsWith('const recordingDays')), false)
  const site = report.files.find(file => file.path === 'landing/site.ts')
  const cutoff = site.replacements.find(replacement => replacement.oldText.includes('introEveningCutoff'))
  assert.match(cutoff.newText, /2026-12-06T20:00:00\.000Z/)
})

test('landing copy is reported for later wording approval and never edited', async () => {
  const sources = await realCodeSources()
  const report = planCodeChanges({sources, input: FUTURE_INPUT})
  const page = report.files.find(file => file.path === 'app/(landing)/courses/masa-banishima/page.tsx')
  assert.equal(page.replacements.length, 0)
  assert.equal(page.deferred.length, 0, 'Journey body is now CMS copy, outside code date replacements')
  const copyTest = report.files.find(file => file.path === 'tests/landing-page-copy.test.mjs')
  assert.equal(copyTest.replacements.length, 0)
  assert.ok(copyTest.deferred.some(entry => entry.reason === 'copy to update when courseDatesAnnounced is turned on'))
})

test('email test scanning separates cycle pins from generic fixtures', async () => {
  const sources = await realCodeSources()
  const report = planCodeChanges({sources, input: FUTURE_INPUT})
  const emailsTest = report.files.find(file => file.path === 'tests/emails.test.mjs')
  const classifications = new Set(emailsTest.detected.map(item => item.classification))
  assert.ok(classifications.has('cycle-pin'))
  assert.ok(classifications.has('generic-fixture'))
  const cycleLines = emailsTest.replacements.map(replacement => replacement.line)
  const fixtureLines = sources['tests/emails.test.mjs'].split('\n')
  for (const expression of ["byKey['opening-survey'].sendAt.toISOString()", "byKey['closing-survey'].sendAt.toISOString()"]) {
    const line = fixtureLines.findIndex(text => text.includes(expression)) + 1
    assert.ok(line > 0 && cycleLines.includes(line), expression)
  }
  const copySet = report.files.find(file => file.path === 'tests/email-copy-set.test.mjs')
  assert.equal(copySet.replacements.length, 0)
  assert.ok(copySet.deferred.some(entry => entry.reason.includes('independent generic schedule fixture')))
})

test('landing intro test pins shift coherently with the new cutoff', async () => {
  const sources = await realCodeSources()
  const report = planCodeChanges({sources, input: FUTURE_INPUT})
  const file = report.files.find(item => item.path === 'tests/landing-intro-evening.test.mjs')
  const cutoff = file.replacements.find(replacement => replacement.oldText.startsWith('const cutoff ='))
  assert.match(cutoff.newText, new RegExp(`new Date\\('${buildSchedule(FUTURE_INPUT).introCutoff.replaceAll('.', '\\.')}'\\)`))
  const title = file.replacements.find(replacement => replacement.oldText.includes('intro-evening cut-off is'))
  assert.match(title.newText, /3\.1\.2027 22:00 Israel time \(UTC\+2\)/)
})

test('documentation schedule is rewritten but unrelated docs stay untouched', async () => {
  const sources = await realCodeSources()
  const report = planCodeChanges({sources, input: FUTURE_INPUT})
  const spec = report.files.find(file => file.path === 'docs/specs/course-emails.md')
  assert.ok(spec.replacements.some(replacement => replacement.newText.includes('welcome') && replacement.newText.includes('11.1 23:00')))
  assert.ok(spec.replacements.some(replacement => replacement.newText.includes('closing-survey') && replacement.newText.includes('11.1 12:00')))
  const emailsDoc = report.files.find(file => file.path === 'docs/course-emails.md')
  assert.equal(emailsDoc.replacements.length, 0)
  const surveysDoc = report.files.find(file => file.path === 'docs/course-surveys.md')
  assert.equal(surveysDoc.replacements.length, 0)
})

test('the generated patch contains no body or title changes and applies to the sources', async () => {
  const sources = baselineCodeSources()
  const report = planCodeChanges({sources, input: SUMMER_INPUT})
  const files = report.files.filter(file => file.replacements.length).map(file => ({
    path: file.path, oldText: sources[file.path], newText: applyReplacements(sources[file.path], file.replacements),
  }))
  const patch = buildPatch(files)
  assert.match(patch, /^--- a\/emails\/masa-cycle2\.ts/m)
  assert.match(patch, /^\+\+\+ b\/surveys\/masa-cycle2\.ts/m)
  for (const file of files.filter(item => item.path === 'emails/masa-cycle2.ts')) {
    for (const pattern of [/title:\s*(`[^`]*`|'[^']*')/g, /body:\s*(`[\s\S]*?`)/g]) {
      assert.deepEqual([...file.oldText.matchAll(pattern)].map(m => m[1]), [...file.newText.matchAll(pattern)].map(m => m[1]))
    }
  }
})

test('unified diff round-trips a small edit with stable hunk headers', () => {
  const oldText = 'a\nb\nc\nd\ne\n'
  const newText = 'a\nb\nC\nd\ne\n'
  const patch = unifiedDiff('x.txt', oldText, newText)
  assert.match(patch, /^--- a\/x\.txt/m)
  assert.match(patch, /^@@ -1,5 \+1,5 @@/m)
  assert.match(patch, /^-c$/m)
  assert.match(patch, /^\+C$/m)
})

// ---------------------------------------------------------------------------
// CLI and standalone
// ---------------------------------------------------------------------------

test('CLI help is safe, lists the exact commands and never needs a database', async () => {
  const logs = []
  const code = await main(['--help'], {log: line => logs.push(line)})
  assert.equal(code, 0)
  const text = logs.join('\n')
  for (const flag of ['--db-only', '--code-only', '--emit-code-patch', '--emit-standalone', '--apply', '--confirm=HASH', '--plan=FILE', '--require-survey', '--link-lessons', '--lesson-map']) {
    assert.ok(text.includes(flag), flag)
  }
  assert.match(text, /RESCHEDULE_ALLOW_APPLY=yes/)
})

test('CLI rejects unknown flags and conflicting modes with fixed codes', async () => {
  const unknown = []
  assert.equal(await main(['--nope'], {log: line => unknown.push(line)}), 1)
  assert.match(unknown[0], /^N1-ERROR UNKNOWN_FLAG:/)
  const conflict = []
  assert.equal(await main(['--db-only', '--code-only', '--start', '2026-12-07', '--time', '21:00', '--intro', '2026-12-06 20:00'], {log: line => conflict.push(line)}), 1)
  assert.match(conflict[0], /^N1-ERROR MODE_CONFLICT:/)
})

test('CLI default mode reports both read-only DB and code plans without writing files', async () => {
  const logs = []
  const client = mockClient()
  const code = await main(['--start', '2026-12-07', '--time', '21:00', '--intro', '2026-12-06 20:00'], {client, log: line => logs.push(line)})
  assert.equal(code, 0)
  assert.equal(logs.at(-1), 'N1-DRYRUN-DONE readOnly=true rolledBack=true')
  assert.ok(logs.some(line => line.startsWith('N1 CODE PLAN')))
  assert.equal(client.queries.at(-1).text, 'ROLLBACK')
})

test('CLI --db performs the read-only dry run and prints the done line last', async () => {
  const logs = []
  const client = mockClient()
  const code = await main(['--db', '--start', '2026-12-07', '--time', '21:00', '--intro', '2026-12-06 20:00'], {client, log: line => logs.push(line)})
  assert.equal(code, 0)
  assert.equal(logs.at(-1), 'N1-DRYRUN-DONE readOnly=true rolledBack=true')
  assert.equal(client.queries[0].text, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
})

test('CLI errors are sanitized and never print a connection string', async () => {
  const logs = []
  const client = mockClient({fail: text => text.includes('FROM courses WHERE slug=') ? new Error('postgres://user:secret@host/db') : null})
  const code = await main(['--db', '--start', '2026-12-07', '--time', '21:00', '--intro', '2026-12-06 20:00'], {client, log: line => logs.push(line)})
  assert.equal(code, 1)
  assert.equal(logs.length, 1)
  assert.match(logs[0], /^N1-ERROR DB_QUERY_FAILED:/)
  assert.doesNotMatch(logs[0], /postgres|secret|host/)
})

test('parseArgs accepts --flag=value and rejects a missing value', () => {
  assert.deepEqual(parseArgs(['--confirm=abc', '--start', '2026-12-07']), {_: [], confirm: 'abc', start: '2026-12-07'})
  assert.throws(() => parseArgs(['--start']), error => error.code === 'FLAG_VALUE_MISSING')
})

test('standalone output is self-contained ESM and runs with pg from the app cwd', async () => {
  const sources = await readModuleSources(path.join(ROOT, 'scripts/reschedule-cycle2'))
  const output = buildStandalone(sources)
  assert.doesNotMatch(output, /from\s+'\.\.?\//)
  assert.doesNotMatch(output, /^export\s/m)
  assert.match(output, /createRequire\(process\.cwd\(\) \+ '\/package\.json'\)/)
  assert.match(output, /const pg = require\('pg'\)/)
  assert.match(output, /--db-only/)
  const directory = await mkdtemp(path.join(ROOT, '..', 'n1-standalone-'))
  try {
    const file = path.join(directory, 'reschedule-cycle2.mjs')
    await writeFile(file, output, 'utf8')
    execFileSync(process.execPath, ['--check', file], {cwd: ROOT})
    const help = execFileSync(process.execPath, [file, '--help'], {cwd: ROOT, encoding: 'utf8'})
    assert.match(help, /N1 cycle-2 reschedule/)
    await mkdir(path.join(directory, 'node_modules/pg'), {recursive: true})
    await writeFile(path.join(directory, 'package.json'), '{}')
    await writeFile(path.join(directory, 'node_modules/pg/package.json'), '{"main":"index.cjs"}')
    const snapshot = snapshotFixture()
    await writeFile(path.join(directory, 'node_modules/pg/index.cjs'), `
      const fixture = ${JSON.stringify(snapshot)};
      module.exports.Client = class {
        on() {} async connect() {} async end() {}
        async query(sql) {
          if (sql.startsWith('BEGIN') || sql === 'ROLLBACK') return {rows: []};
          if (sql === 'SHOW transaction_read_only') return {rows: [{transaction_read_only: 'on'}]};
          if (sql.includes('information_schema.columns')) return {rows: [{column_name: 'publish_at'}]};
          if (sql.includes('FROM courses')) return {rows: [fixture.course]};
          if (sql.includes('FROM course_emails')) return {rows: fixture.emails};
          if (sql.includes('FROM lessons')) return {rows: fixture.lessons};
          throw new Error('unexpected synthetic SQL');
        }
      };
    `)
    const result = execFileSync(process.execPath, [file, '--db-only', '--start', '2026-12-07', '--time', '21:00', '--intro', '2026-12-06 20:00'], {
      cwd: directory, encoding: 'utf8', env: {DATABASE_URL: 'postgresql://synthetic.invalid/n1'},
    })
    assert.match(result, /timestampChanges=0/)
    assert.match(result, /N1-DRYRUN-DONE readOnly=true rolledBack=true/)
    assert.doesNotMatch(result, /N1 CODE PLAN/)
  } finally {
    await rm(directory, {recursive: true, force: true})
  }
})

test('the pure planner has no filesystem imports', async () => {
  const source = await repoSource('scripts/reschedule-cycle2/planner.mjs')
  assert.doesNotMatch(source, /from\s+'node:fs|from\s+'fs|from\s+'node:path/)
})

test('formatJerusalem is deterministic and shows the DST offset', () => {
  assert.equal(formatJerusalem('2026-12-07T19:00:00.000Z'), '2026-12-07 21:00 (UTC+2)')
  assert.equal(formatJerusalem('2027-07-04T18:00:00.000Z'), '2027-07-04 21:00 (UTC+3)')
})


test('replanning after mocked apply preserves nonnull release and not_before exactly', async () => {
  const snapshot = snapshotFixture({lessons: [{id: 701, course_id: 42, state: 'published', position: 1, publish_at: '2026-12-08T05:15:31.123Z'}]})
  snapshot.emails.find(row => row.key === 'day-1').not_before = '2026-12-08T06:01:32.456Z'
  const plan = planFor(FUTURE_INPUT, {}, snapshot)
  const client = mockClient({snapshot})
  await dbApply({client, plan, confirm: plan.hash, allowApply: 'yes', now: NOW})
  const applied = structuredClone(snapshot)
  for (const step of plan.steps) {
    const rows = step.table === 'courses' ? [applied.course] : applied[step.table === 'course_emails' ? 'emails' : 'lessons']
    rows.find(row => row.id === step.id)[step.column] = step.new
  }
  assert.equal(applied.lessons[0].publish_at, '2027-01-05T05:15:31.123Z')
  assert.equal(applied.emails.find(row => row.key === 'day-1').not_before, '2027-01-05T06:01:32.456Z')
  const again = planFor(FUTURE_INPUT, {}, applied)
  assert.deepEqual(again.steps, [])
  assert.equal(formatPlan(again).join('\n'), formatPlan(planFor(FUTURE_INPUT, {}, applied)).join('\n'))
})

test('T14 generator replaces both EXPECTED_TIMES and its old population loop', () => {
  const source = `const EXPECTED_TIMES = {
  'welcome': {deadline: new Date('2026-12-14T21:00:00Z')}
}
for (let i = 1; i <= 7; i++) {
  EXPECTED_TIMES[\`day-\${i}\`] = oldTime(i)
}
`
  const report = planCodeChanges({sources: {'ops/t14-readiness.mjs': source}, input: FUTURE_INPUT})
  const generated = applyReplacements(source, report.files[0].replacements)
  assert.doesNotMatch(generated, /oldTime|for \(let/)
  assert.equal((generated.match(/new Date/g) ?? []).length, 17)
  assert.match(generated, /2027-01-11T21:00:00.000Z/)
})


test('a changed session time proposes daily conditional body wording without editing it', async () => {
  const source = baselineCodeSources()['emails/masa-cycle2.ts']
  const report = planCodeChanges({sources: {'emails/masa-cycle2.ts': source}, input: {...FUTURE_INPUT, time: '22:30'}})
  const file = report.files[0]
  assert.ok(file.approvals.some(item => item.kind === 'body' && item.proposedText.includes('נתראה הערב ב-22:30!')))
  assert.ok(file.approvals.some(item => item.kind === 'body' && item.proposedText.includes('בעוד חצי שעה, ב-22:30')))
  const generated = applyReplacements(source, file.replacements)
  assert.ok(generated.includes('נתראה הערב ב-21:00!'))
})

test('replanning generated sources is idempotent and the final seed imports cleanly', async () => {
  let sources = baselineCodeSources()
  const original = titleAndBody(sources['emails/masa-cycle2.ts'])
  const summer = buildSchedule(SUMMER_INPUT)
  const readinessPath = 'ops/t14-readiness.mjs'
  const blankLines = source => source.split('\n').filter(line => line === '').length
  let readinessBlanks = null

  for (const input of [FUTURE_INPUT, SUMMER_INPUT, SUMMER_INPUT]) {
    const report = planCodeChanges({sources, input})
    for (const file of report.files) {
      const lines = sources[file.path].split('\n')
      for (const replacement of file.replacements) assert.equal(lines[replacement.line - 1], replacement.oldText, `${file.path}:${replacement.line}`)
      sources[file.path] = applyReplacements(sources[file.path], file.replacements)
    }
    const blanks = blankLines(sources[readinessPath])
    if (readinessBlanks === null) readinessBlanks = blanks
    else assert.equal(blanks, readinessBlanks, 'replans never grow the readiness whitespace')
  }

  const emailSource = sources['emails/masa-cycle2.ts']
  const surveySource = sources['surveys/masa-cycle2.ts']
  const readinessSource = sources[readinessPath]
  assert.deepEqual(titleAndBody(emailSource), original, 'titles and bodies survive every replan')
  for (const name of ['n1DaySendAt', 'n1ReminderSendAt', 'n1ReminderSendUntil']) {
    assert.equal((emailSource.match(new RegExp(`const ${name} =`, 'g')) ?? []).length, 1, `${name} declared exactly once`)
  }
  assert.doesNotMatch(emailSource, /\bisraelWinter\(/)
  assert.doesNotMatch(surveySource, /\bisraelWinter\(/)
  const unchanged = planCodeChanges({sources, input: SUMMER_INPUT})
  assert.equal(unchanged.summary.replacements, 0, 'same-input replan makes no schedule edits')
  const readinessPlan = unchanged.files.find(file => file.path === readinessPath)
  assert.equal(readinessPlan.replacements.length, 0, 'identical readiness input emits no replacements')
  assert.equal(applyReplacements(readinessSource, readinessPlan.replacements), readinessSource, 'identical readiness replan is byte-for-byte identical')
  assert.equal((readinessSource.match(/^  '([^']+)':/gm) ?? []).length, 17, 'EXPECTED_TIMES pins all 17 keys')
  assert.ok(readinessSource.includes(unchanged.expectedTimes), 'EXPECTED_TIMES equals the generated block')
  assert.doesNotMatch(readinessSource, /oldTime|for \(let/, 'original population loop was removed')
  assert.equal((readinessSource.match(/KEEP: unrelated readiness assertion/g) ?? []).length, 1, 'unrelated readiness source survives replanning')

  const directory = await mkdtemp(path.join(ROOT, '.n1-seed-'))
  try {
    const write = async (relative, text) => {
      const file = path.join(directory, relative)
      await mkdir(path.dirname(file), {recursive: true})
      await writeFile(file, text, 'utf8')
      return file
    }
    const asModule = text => text
      .replaceAll("'../landing/site.ts'", "'../landing/site.mjs'")
      .replaceAll("'../emails/schedule.ts'", "'../emails/schedule.mjs'")
      .replaceAll("'./config.ts'", "'./config.mjs'")
      .replaceAll("'./schedule.ts'", "'./schedule.mjs'")
    const emailFile = await write('emails/masa-cycle2.mjs', asModule(emailSource))
    const surveyFile = await write('surveys/masa-cycle2.mjs', asModule(surveySource))
    const readinessFile = await write('ops/t14-readiness.mjs', readinessSource)
    await write('landing/site.mjs', "export const introWhatsAppUrl = 'https://example.invalid/intro'\n")
    await write('emails/config.mjs', "export const defaultSender = 'synthetic'\n")
    await write('emails/schedule.mjs', "export function israelWinter() { throw new Error('israelWinter must not be called') }\n")
    for (const file of [emailFile, surveyFile, readinessFile]) execFileSync(process.execPath, ['--check', file], {cwd: ROOT})

    // Import the generated seed: no app, worker, database or network is involved.
    const emailModule = await import(pathToFileURL(emailFile).href)
    const surveyModule = await import(pathToFileURL(surveyFile).href)
    const byKey = new Map(emailModule.masaCycle2Emails.map(email => [email.key, email]))
    assert.equal(byKey.size, 17)
    const iso = value => value.toISOString()
    assert.equal(iso(byKey.get('welcome').sendUntil), summer.welcomeUntil)
    assert.equal(iso(byKey.get('opening-survey').sendAt), summer.opening.sendAt)
    assert.equal(iso(byKey.get('opening-survey').sendUntil), summer.opening.sendUntil)
    for (let index = 0; index < 7; index++) {
      assert.equal(iso(byKey.get(`day-${index + 1}`).sendAt), summer.dayMornings[index])
      assert.equal(iso(byKey.get(`reminder-${index + 1}`).sendAt), summer.reminders[index])
      assert.equal(iso(byKey.get(`reminder-${index + 1}`).sendUntil), summer.evenings[index])
    }
    assert.equal(iso(byKey.get('closing-survey').sendAt), summer.closing.sendAt)
    assert.equal(iso(byKey.get('closing-survey').sendUntil), summer.closing.sendUntil)
    assert.equal(iso(emailModule.masaSurveyAfterOpensAt), summer.closing.sendAt)
    assert.equal(iso(surveyModule.masaSurveyAfterOpensAt), summer.closing.sendAt)
  } finally {
    await rm(directory, {recursive: true, force: true})
  }
})
