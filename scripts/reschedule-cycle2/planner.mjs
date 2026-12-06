// Pure planner: no filesystem, network or database access.
// All instants are Asia/Jerusalem wall times resolved with Intl and emitted as ISO UTC.
import {createHash} from 'node:crypto'
import {EXCLUDED_COURSE_IDS, fail} from './errors.mjs'
import {
  addCalendarDays, calendarDaysBetween, formatJerusalem, normalizeTimestamp,
  parseDate, parseTime, resolveWallTime, shiftInstantByCalendarDays, toIso, zonedParts,
} from './time.mjs'

export const PLAN_SCHEMA = 'n1-reschedule-plan/v1'
export const MASA_SLUG = 'masa-banishima'
export const BASELINE_START = '2026-12-07'
// Mirrors emails/schedule.ts defaultWindowHours without importing TS. Never change it here.
export const DEFAULT_WINDOW_HOURS = 12
// Only publish_at is shifted. Other columns are not guessed; discovery is read-only.
export const LESSON_SCHEDULED_COLUMNS = Object.freeze(['publish_at'])
export const EXPECTED_EMAIL_KEYS = Object.freeze([
  'welcome', 'opening-survey',
  ...Array.from({length: 7}, (_, index) => `day-${index + 1}`),
  ...Array.from({length: 7}, (_, index) => `reminder-${index + 1}`),
  'closing-survey',
])

const DAY_KEYS = Object.freeze(Array.from({length: 7}, (_, index) => `day-${index + 1}`))

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item)).join(',')}]`
  const keys = Object.keys(value).filter(key => value[key] !== undefined).sort()
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
}

export function planHash(plan) {
  const payload = {
    schema: plan.schema,
    courseSlug: plan.courseSlug,
    input: plan.input,
    options: plan.options,
    snapshot: plan.snapshot,
    steps: plan.steps,
  }
  return createHash('sha256').update(canonicalJson(payload)).digest('hex')
}

export function normalizeInput(input) {
  if (!input || typeof input !== 'object') fail('INPUT_REQUIRED')
  const start = parseDate(input.start).iso
  const time = parseTime(input.time).text
  if (typeof input.intro !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(input.intro)) fail('INVALID_INTRO')
  const [introDate, introTime] = input.intro.split(' ')
  parseDate(introDate)
  parseTime(introTime)
  return {start, time, intro: `${introDate} ${introTime}`}
}

export function parseLessonMap(value) {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'object') return normalizeLessonMap(value)
  if (typeof value !== 'string') fail('LESSON_MAP_INVALID')
  const map = {}
  for (const entry of value.split(',')) {
    const trimmed = entry.trim()
    if (!trimmed) continue
    const match = /^(day-[1-7]):(\d+)$/.exec(trimmed)
    if (!match) fail('LESSON_MAP_INVALID')
    const id = Number(match[2])
    if (!Number.isSafeInteger(id) || id <= 0) fail('LESSON_MAP_INVALID')
    if (Object.hasOwn(map, match[1])) fail('LESSON_MAP_INVALID')
    map[match[1]] = id
  }
  return normalizeLessonMap(map)
}

function normalizeLessonMap(map) {
  const normalized = {}
  for (const key of DAY_KEYS) {
    if (!Object.hasOwn(map, key)) continue
    const id = Number(map[key])
    if (!Number.isSafeInteger(id) || id <= 0) fail('LESSON_MAP_INVALID')
    normalized[key] = id
  }
  const extra = Object.keys(map).filter(key => !DAY_KEYS.includes(key))
  if (extra.length) fail('LESSON_MAP_INVALID')
  return normalized
}

export function normalizeOptions(options = {}) {
  return {
    requireSurvey: options.requireSurvey === true,
    linkLessons: options.linkLessons === true,
    lessonMap: normalizeLessonMap(options.lessonMap ?? {}),
  }
}

// Core cycle-2 schedule. Seven consecutive Jerusalem evenings at the input time.
export function buildSchedule(inputValue) {
  const input = normalizeInput(inputValue)
  const [introDate, introTime] = input.intro.split(' ')
  const intro = resolveWallTime(introDate, introTime)
  const evenings = []
  const dayMornings = []
  for (let index = 0; index < 7; index++) {
    const eveningDate = addCalendarDays(input.start, index)
    evenings.push(toIso(resolveWallTime(eveningDate, input.time)))
    dayMornings.push(toIso(resolveWallTime(addCalendarDays(eveningDate, 1), '08:00')))
  }
  const reminders = evenings.map(evening => toIso(new Date(new Date(evening).getTime() - 30 * 60_000)))
  const opening = {
    sendAt: toIso(resolveWallTime(input.start, '12:00')),
    sendUntil: evenings[6],
  }
  const closing = {
    sendAt: toIso(resolveWallTime(addCalendarDays(input.start, 7), '12:00')),
    sendUntil: toIso(resolveWallTime(addCalendarDays(input.start, 14), '12:00')),
  }
  // Actual seed rule: calendar day after evening 7 at 23:00 (seed: 14.12 23:00).
  // The task text's "evening7+2h" is inaccurate: evening 7 is 13.12 21:00.
  // At 21:00 this equals day-7 morning 23:00, i.e. evening7 + 1 calendar day and + 2 hours.
  const welcomeUntil = toIso(resolveWallTime(addCalendarDays(input.start, 7), '23:00'))
  const introCutoff = toIso(new Date(intro.getTime() + 2 * 3_600_000))
  return {
    start: input.start,
    time: input.time,
    intro: input.intro,
    introInstant: toIso(intro),
    introCutoff,
    evenings,
    dayMornings,
    reminders,
    opening,
    closing,
    welcomeUntil,
    surveyAfterOpensAt: closing.sendAt,
  }
}

function templateTargets(schedule) {
  const targets = {
    welcome: {trigger: 'enrollment', send_at: null, send_until: schedule.welcomeUntil, not_before: undefined},
    'opening-survey': {trigger: 'scheduled', send_at: schedule.opening.sendAt, send_until: schedule.opening.sendUntil, not_before: undefined},
    'closing-survey': {trigger: 'scheduled', send_at: schedule.closing.sendAt, send_until: schedule.closing.sendUntil, not_before: undefined},
  }
  for (let index = 0; index < 7; index++) {
    targets[`day-${index + 1}`] = {trigger: 'scheduled', send_at: schedule.dayMornings[index], send_until: null, not_before: undefined}
    targets[`reminder-${index + 1}`] = {trigger: 'scheduled', send_at: schedule.reminders[index], send_until: schedule.evenings[index], not_before: undefined}
  }
  return targets
}

function lessonFindingCommand(input, lessonMap) {
  const map = DAY_KEYS.map(key => `${key}:${lessonMap[key] ?? '<lessonId>'}`).join(',')
  return `node scripts/reschedule-cycle2/cli.mjs --start ${input.start} --time ${input.time} --intro '${input.intro}' --db --link-lessons --lesson-map '${map}'`
}

function shiftPreserved(value, fromStart, toStart) {
  if (value === null || value === undefined) return {value: null, shifted: false}
  const shifted = shiftInstantByCalendarDays(value, fromStart, toStart)
  return {value: shifted, shifted: shifted !== normalizeTimestamp(value)}
}

function deriveAnchor(snapshot) {
  const opening = (snapshot?.emails ?? []).find(email => email.key === 'opening-survey')
  const sendAt = normalizeTimestamp(opening?.send_at)
  if (!sendAt) return null
  return zonedParts(sendAt).date
}

function dayDeadline(schedule, dayIndex) {
  return new Date(new Date(schedule.dayMornings[dayIndex]).getTime() + DEFAULT_WINDOW_HOURS * 3_600_000).toISOString()
}

export function buildPlan({input: inputValue, options: optionsValue, snapshot}) {
  const input = normalizeInput(inputValue)
  const options = normalizeOptions(optionsValue)
  if (!snapshot?.course || snapshot.course.slug !== MASA_SLUG) fail('COURSE_NOT_FOUND')
  if (EXCLUDED_COURSE_IDS.includes(Number(snapshot.course.id))) fail('COURSE_EXCLUDED')
  const schedule = buildSchedule(input)
  const oldAnchor = deriveAnchor(snapshot)
  const anchor = oldAnchor ?? input.start
  const targets = templateTargets(schedule)
  const findings = []
  const steps = []
  const templates = []
  let blocked = oldAnchor === null
  if (blocked) findings.push({code: 'CYCLE_ANCHOR_MISSING', message: 'opening-survey send_at is missing; cannot safely derive the old cycle anchor; apply blocked'})

  const emails = [...(snapshot.emails ?? [])].sort((a, b) => String(a.key).localeCompare(String(b.key)) || Number(a.id) - Number(b.id))
  const byKey = new Map()
  for (const email of emails) {
    if (byKey.has(email.key)) {
      findings.push({code: 'EMAIL_DUPLICATE', message: `duplicate email template key: ${email.key}`})
      blocked = true
      continue
    }
    byKey.set(email.key, email)
  }
  for (const key of EXPECTED_EMAIL_KEYS) {
    if (!byKey.has(key)) {
      findings.push({code: 'EMAIL_MISSING', message: `missing email template: ${key}`})
      blocked = true
    }
  }
  for (const key of byKey.keys()) {
    if (!EXPECTED_EMAIL_KEYS.includes(key)) findings.push({code: 'EMAIL_EXTRA', message: `extra email template not in the 17-key schedule: ${key}`})
  }

  for (const key of EXPECTED_EMAIL_KEYS) {
    const email = byKey.get(key)
    if (!email) continue
    const target = targets[key]
    const oldValues = {
      send_at: normalizeTimestamp(email.send_at),
      send_until: normalizeTimestamp(email.send_until),
      not_before: normalizeTimestamp(email.not_before),
    }
    const newValues = {
      send_at: target.send_at ?? null,
      send_until: target.send_until ?? null,
      not_before: oldValues.not_before === null ? null : shiftPreserved(oldValues.not_before, anchor, input.start).value,
    }
    if (oldValues.not_before !== null && newValues.not_before !== oldValues.not_before) {
      findings.push({code: 'NOT_BEFORE_SHIFTED', message: `${key} not_before shifted from the current cycle anchor wall calendar date (deviation from null)`})
    }
    if (email.trigger !== target.trigger) {
      blocked = true
      findings.push({code: 'EMAIL_TRIGGER_MISMATCH', message: `${key} trigger is ${email.trigger}; expected ${target.trigger} (never changed)`})
    }
    const changes = []
    for (const column of ['send_at', 'send_until', 'not_before']) {
      if (oldValues[column] === newValues[column]) continue
      changes.push(column)
      steps.push({name: `email:${key}:${column}`, table: 'course_emails', id: Number(email.id), column, old: oldValues[column], new: newValues[column]})
    }
    templates.push({key, id: Number(email.id), old: oldValues, new: newValues, changes})
  }

  const closing = byKey.get('closing-survey')
  const surveyOld = normalizeTimestamp(snapshot.course.survey_after_opens_at)
  if (closing && surveyOld !== schedule.surveyAfterOpensAt) {
    steps.push({name: 'course:survey-after-opens-at', table: 'courses', id: Number(snapshot.course.id), column: 'survey_after_opens_at', old: surveyOld, new: schedule.surveyAfterOpensAt})
  }

  // Day-N lesson links (#172). Never guess from position and never create lessons.
  for (let index = 0; index < 7; index++) {
    const dayKey = `day-${index + 1}`
    const email = byKey.get(dayKey)
    if (!email) continue
    const mapped = options.lessonMap[dayKey]
    const oldLink = email.requires_lesson_id === null || email.requires_lesson_id === undefined ? null : Number(email.requires_lesson_id)
    if (mapped !== undefined) {
      if (!options.linkLessons) {
        findings.push({code: 'LESSON_LINK_FLAG_REQUIRED', message: `${dayKey} mapping is present but --link-lessons was not passed; no link step`})
        continue
      }
      const lesson = (snapshot.lessons ?? []).find(item => Number(item.id) === mapped)
      if (!lesson || Number(lesson.course_id) !== Number(snapshot.course.id)) fail('LESSON_NOT_FOUND')
      if (lesson.state !== 'published') fail('LESSON_NOT_PUBLISHED')
      const publishAt = normalizeTimestamp(lesson.publish_at)
      const deadline = dayDeadline(schedule, index)
      const proposedRelease = publishAt === null ? null : shiftInstantByCalendarDays(publishAt, anchor, input.start)
      // Validate the release that would be in effect after this plan (shifted), not the old one.
      if (proposedRelease !== null && proposedRelease >= deadline) fail('LESSON_NOT_RELEASED')
      if (oldLink !== null && oldLink !== mapped) fail('LESSON_LINK_CONFLICT')
      if (oldLink === mapped) {
        findings.push({code: 'LESSON_LINK_UNCHANGED', message: `${dayKey} already links lesson ${mapped}; no step`})
      } else {
        steps.push({name: `link-lesson:${dayKey}`, table: 'course_emails', id: Number(email.id), column: 'requires_lesson_id', old: oldLink, new: mapped})
      }
    } else if (oldLink === null) {
      findings.push({code: 'DAY_LESSON_MISSING', day: index + 1, message: `no lesson yet for ${dayKey}: link after recording ${index + 1}`, command: lessonFindingCommand(input, options.lessonMap)})
    } else {
      // Existing link: still validate shifted release against the new deadline.
      const lesson = (snapshot.lessons ?? []).find(item => Number(item.id) === oldLink)
      if (!lesson || Number(lesson.course_id) !== Number(snapshot.course.id) || lesson.state !== 'published') {
        findings.push({code: 'LESSON_LINK_INVALID', message: `${dayKey} existing link is not a published same-course lesson; apply blocked`})
        blocked = true
      } else {
        const publishAt = normalizeTimestamp(lesson.publish_at)
        const proposedRelease = publishAt === null ? null : shiftInstantByCalendarDays(publishAt, anchor, input.start)
        const deadline = dayDeadline(schedule, index)
        if (proposedRelease !== null && proposedRelease >= deadline) {
          findings.push({code: 'LESSON_LINK_INVALID', message: `${dayKey} linked lesson ${oldLink} has proposed shifted release ${proposedRelease} not before deadline ${deadline}; review manually`})
          blocked = true
        }
      }
      findings.push({code: 'DAY_LESSON_LINKED', day: index + 1, message: `${dayKey} already links lesson ${oldLink}; mapping not requested`})
    }
  }

  // #173 survey_required, gated. Survey enabled flags are read only and never changed.
  const requiredActual = snapshot.course.survey_required ?? null
  if (options.requireSurvey) {
    if (requiredActual !== true) {
      steps.push({name: 'course:require-survey', table: 'courses', id: Number(snapshot.course.id), column: 'survey_required', old: requiredActual, new: true})
      findings.push({code: 'SURVEY_REQUIRED_STEP', message: `[#173] survey_required ${String(requiredActual)} -> true (named step require-survey); survey enabled flags stay unchanged`})
    } else {
      findings.push({code: 'SURVEY_REQUIRED_UNCHANGED', message: `[#173] survey_required is already true (actual=true wanted=true); no step`})
    }
  } else {
    findings.push({code: 'SURVEY_REQUIRED_GATED', message: `[#173] survey_required actual=${String(requiredActual)} wanted=true; not changed without --require-survey (survey enabled flags are never changed)`})
  }

  // Lessons: publish_at only, same calendar offset from current cycle anchor, Jerusalem wall time.
  for (const lesson of [...(snapshot.lessons ?? [])].sort((a, b) => Number(a.id) - Number(b.id))) {
    for (const column of LESSON_SCHEDULED_COLUMNS) {
      if (!Object.hasOwn(lesson, column)) continue
      const oldValue = normalizeTimestamp(lesson[column])
      if (oldValue === null) continue
      const shifted = shiftInstantByCalendarDays(oldValue, anchor, input.start)
      if (shifted === oldValue) continue
      steps.push({name: `lesson:${Number(lesson.id)}:${column}`, table: 'lessons', id: Number(lesson.id), column, old: oldValue, new: shifted})
    }
    if (normalizeTimestamp(lesson.publish_at) === null) findings.push({code: 'LESSON_PUBLISH_AT_NULL', message: `lesson ${Number(lesson.id)} publish_at is null; preserved`})
  }

  findings.push({code: 'WELCOME_RULE', message: 'welcome send_until = calendar day after evening 7 at 23:00 (seed: 14.12 23:00). The task text "evening7+2h" is inaccurate because evening 7 is 13.12 21:00; at 21:00 this equals day-7 morning 23:00.'})
  findings.push({code: 'TEXT_APPROVAL', message: 'date-bearing titles and body times are never changed here; the code artifact lists proposed text for Aharon approval'})

  const plan = {
    schema: PLAN_SCHEMA,
    courseSlug: MASA_SLUG,
    anchor,
    input,
    options,
    schedule,
    snapshot,
    templates: templates.sort((a, b) => EXPECTED_EMAIL_KEYS.indexOf(a.key) - EXPECTED_EMAIL_KEYS.indexOf(b.key)),
    steps: steps.sort((a, b) => `${a.table}:${a.id}:${a.column}:${a.name}`.localeCompare(`${b.table}:${b.id}:${b.column}:${b.name}`)),
    findings,
    blocked,
  }
  plan.hash = planHash(plan)
  return plan
}

export function verifySavedPlan(plan, {confirm, now = new Date()} = {}) {
  if (!plan || plan.schema !== PLAN_SCHEMA || typeof plan.hash !== 'string') fail('PLAN_INVALID')
  if (confirm !== plan.hash) fail('CONFIRM_MISMATCH')
  if (planHash(plan) !== plan.hash) fail('PLAN_HASH_MISMATCH')
  if (!plan.snapshot?.course || plan.snapshot.course.slug !== MASA_SLUG) fail('PLAN_INVALID')
  if (EXCLUDED_COURSE_IDS.includes(Number(plan.snapshot.course.id))) fail('COURSE_EXCLUDED')
  const options = normalizeOptions(plan.options)
  if (canonicalJson(options) !== canonicalJson(plan.options)) fail('PLAN_TAMPERED')
  const rebuilt = buildPlan({input: plan.input, options, snapshot: plan.snapshot})
  if (rebuilt.blocked) fail('PLAN_BLOCKED')
  if (canonicalJson(rebuilt.steps) !== canonicalJson(plan.steps)) fail('PLAN_TAMPERED')
  if (canonicalJson(rebuilt.snapshot) !== canonicalJson(plan.snapshot)) fail('PLAN_TAMPERED')
  const nowIso = now instanceof Date ? now.toISOString() : new Date(now).toISOString()
  const timeColumns = new Set(['send_at', 'send_until', 'not_before', 'survey_after_opens_at', ...LESSON_SCHEDULED_COLUMNS])
  for (const step of plan.steps) {
    if (!timeColumns.has(step.column) || step.new === null) continue
    if (step.new <= nowIso) fail('PAST_SCHEDULE')
  }
  return rebuilt
}

export function formatPlan(plan) {
  const lines = []
  lines.push(`N1 PLAN ${plan.hash}`)
  lines.push(`course ${plan.courseSlug} id=${plan.snapshot.course.id} survey_required=${String(plan.snapshot.course.survey_required ?? null)} survey_after_opens_at=${plan.snapshot.course.survey_after_opens_at ?? 'null'}`)
  lines.push(`rows courses=1 course_emails=${plan.snapshot.emails.length} lessons=${plan.snapshot.lessons.length}`)
  lines.push(`email keys: ${plan.snapshot.emails.map(email => email.key).sort().join(', ')}`)
  for (const template of plan.templates) {
    if (!template.changes.length) {
      lines.push(`- ${template.key}: no timestamp change (send_at=${template.old.send_at ?? 'null'} send_until=${template.old.send_until ?? 'null'} not_before=${template.old.not_before ?? 'null'})`)
      continue
    }
    for (const column of template.changes) {
      lines.push(`- ${template.key} ${column}: ${template.old[column] ?? 'null'} -> ${template.new[column] ?? 'null'}`)
    }
  }
  const courseSteps = plan.steps.filter(step => step.table === 'courses')
  for (const step of courseSteps) lines.push(`- course ${step.column}: ${step.old ?? 'null'} -> ${step.new ?? 'null'} [${step.name}]`)
  const lessonSteps = plan.steps.filter(step => step.table === 'lessons')
  for (const step of lessonSteps) lines.push(`- lesson ${step.id} ${step.column}: ${step.old ?? 'null'} -> ${step.new ?? 'null'} [${step.name}]`)
  const linkSteps = plan.steps.filter(step => step.name.startsWith('link-lesson:'))
  for (const step of linkSteps) lines.push(`- ${step.name}: ${step.old ?? 'null'} -> ${step.new ?? 'null'}`)
  lines.push(`steps: ${plan.steps.length} timestampChanges=${plan.steps.filter(step => !['requires_lesson_id', 'survey_required'].includes(step.column)).length}`)
  lines.push('findings:')
  for (const finding of plan.findings) {
    const tag = finding.code === 'DAY_LESSON_MISSING' ? ' [#172]' : finding.code.startsWith('SURVEY_REQUIRED') ? ' [#173]' : ''
    lines.push(`- ${finding.code}${tag}: ${finding.message}`)
    if (finding.command) lines.push(`  later: ${finding.command}`)
  }
  lines.push(`N1-PLAN-DONE blocked=${plan.blocked}`)
  return lines
}

export function formatSchedule(schedule) {
  const lines = [`N1 SCHEDULE start=${schedule.start} time=${schedule.time} intro=${schedule.intro}`]
  lines.push(`intro cutoff: ${schedule.introCutoff}`)
  lines.push(`opening-survey: ${schedule.opening.sendAt} -> ${schedule.opening.sendUntil}`)
  for (let index = 0; index < 7; index++) {
    lines.push(`evening-${index + 1}: ${schedule.evenings[index]} | day-${index + 1} morning: ${schedule.dayMornings[index]} | reminder-${index + 1}: ${schedule.reminders[index]}`)
  }
  lines.push(`closing-survey: ${schedule.closing.sendAt} -> ${schedule.closing.sendUntil}`)
  lines.push(`welcome until: ${schedule.welcomeUntil}`)
  lines.push(`survey_after_opens_at: ${schedule.surveyAfterOpensAt}`)
  lines.push('N1-SCHEDULE-DONE')
  return lines
}

export function scheduleDisplaySummary(schedule) {
  return {
    start: schedule.start,
    evening7: formatJerusalem(schedule.evenings[6]),
    closing: formatJerusalem(schedule.closing.sendAt),
    welcomeUntil: formatJerusalem(schedule.welcomeUntil),
    introCutoff: formatJerusalem(schedule.introCutoff),
    days: calendarDaysBetween(schedule.start, zonedParts(schedule.closing.sendAt).date),
  }
}
