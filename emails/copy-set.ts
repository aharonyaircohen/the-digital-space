// Pure helpers for the admin "copy email set" action. They only read their inputs:
// the source templates are never changed, and nothing here writes or sends.
// Timestamps are stored in UTC; calendar days and wall-clock times are Israel time.

import { createHash } from 'node:crypto'

const zone = 'Asia/Jerusalem'
const hour = 3_600_000
const calendarFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

export type CopyTiming = Date | string | null | undefined
export type CopyableEmail = {
  id?: string | number
  updatedAt?: CopyTiming
  key: string
  title: string
  trigger: 'enrollment' | 'scheduled'
  subject: string
  body: string
  ctaLabel?: string | null
  ctaUrl?: string | null
  sendAt?: CopyTiming
  sendUntil?: CopyTiming
  notBefore?: CopyTiming
  status?: string | null
}
export type CivilDate = {year: number; month: number; day: number}
export type SkippedKey = {key: string; title: string}
export type PlannedEmail = {
  key: string
  title: string
  trigger: string
  subject: string
  body: string
  ctaLabel: string | null
  ctaUrl: string | null
  status: 'draft'
  oldSendAt: string | null
  newSendAt: string | null
  oldSendUntil: string | null
  newSendUntil: string | null
  oldNotBefore: string | null
  newNotBefore: string | null
  bodyMarked: boolean
  error: string | null
  data: Record<string, unknown> | null
}
export type CopyPlan = {created: PlannedEmail[]; skipped: SkippedKey[]; shiftDays: number}

const nonexistentLocalTime = 'המועד המקומי אינו קיים אחרי המעבר לשעון קיץ.'
const invalidWindow = 'סוף חלון השליחה צריך להיות אחרי מועד השליחה.'

type Parts = CivilDate & {hour: number; minute: number; second: number; ms: number}

function localParts(date: Date): Parts {
  const values: Record<string, string> = {}
  for (const part of calendarFormatter.formatToParts(date)) values[part.type] = part.value
  return {
    year: Number(values.year), month: Number(values.month), day: Number(values.day),
    hour: Number(values.hour), minute: Number(values.minute), second: Number(values.second),
    ms: date.getUTCMilliseconds(),
  }
}

function wallTime(parts: Parts) {
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, parts.ms)
}

function offsetAt(instant: number) {
  return wallTime(localParts(new Date(instant))) - instant
}

function asDate(value: CopyTiming): Date | null {
  if (value === null || value === undefined || value === '') return null
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

function iso(value: CopyTiming) {
  const date = asDate(value)
  return date ? date.toISOString() : null
}

// Shift a calendar date in Asia/Jerusalem and keep that day's local wall-clock time,
// so a spring-forward or fall-back day is never treated as 24 UTC hours.
export function shiftByDays(value: Date | string, days: number): Date {
  const date = asDate(value)
  if (!date) throw new Error('אין תאריך להזזה.')
  if (!Number.isSafeInteger(days)) throw new Error('הזזה בימים חייבת להיות מספר שלם.')
  const source = localParts(date)
  const wall = Date.UTC(source.year, source.month - 1, source.day + days, source.hour, source.minute, source.second, source.ms)
  const preferred = offsetAt(date.getTime())
  // The two offsets around the transition both get a chance; preferring the source
  // offset keeps an ambiguous repeated hour on the same side of the fallback.
  const offsets = [...new Set([preferred, offsetAt(wall), offsetAt(wall - 6 * hour), offsetAt(wall + 6 * hour)])]
  for (const offset of offsets) {
    const candidate = wall - offset
    const actual = localParts(new Date(candidate))
    if (wallTime(actual) === wall) return new Date(candidate)
  }
  // A wall-clock time inside the skipped spring-forward hour has no instant. Never
  // invent one: preview and confirm both surface the problem to the admin instead.
  throw new Error(nonexistentLocalTime)
}

export function calendarDate(value: CopyTiming): CivilDate | null {
  const date = asDate(value)
  if (!date) return null
  const {year, month, day} = localParts(date)
  return {year, month, day}
}

export function parseCalendarDate(value: string): CivilDate {
  const text = String(value ?? '').trim()
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (dateOnly) {
    const [, y, m, d] = dateOnly
    const year = Number(y), month = Number(m), day = Number(d)
    const check = new Date(Date.UTC(year, month - 1, day))
    if (year >= 1000 && month >= 1 && month <= 12 && day >= 1 && day <= 31 &&
        check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day) {
      return {year, month, day}
    }
    throw new Error('מועד ראשון חדש אינו תקין.')
  }
  const date = new Date(text)
  if (!Number.isFinite(date.getTime())) throw new Error('מועד ראשון חדש אינו תקין.')
  return calendarDate(date)!
}

function dayNumber(date: CivilDate) {
  return Math.round(Date.UTC(date.year, date.month - 1, date.day) / 86_400_000)
}

// Anchor on the earliest sendAt Israel calendar date; if no email has one, use the
// earliest of all three timing fields. Numeric strings from forms are not dates.
export function shiftDaysForFirstDate(emails: readonly CopyableEmail[], newFirstDate: string): number {
  const dates = (field: 'sendAt' | 'sendUntil' | 'notBefore') =>
    emails.map(email => calendarDate(email[field])).filter((value): value is CivilDate => value !== null)
  const primary = dates('sendAt')
  const anchors = primary.length ? primary : [...primary, ...dates('sendUntil'), ...dates('notBefore')]
  if (!anchors.length) throw new Error('אין בקורס המקור תאריך לחישוב ההזזה.')
  const first = anchors.reduce((earliest, value) => dayNumber(value) < dayNumber(earliest) ? value : earliest)
  return dayNumber(parseCalendarDate(newFirstDate)) - dayNumber(first)
}

// dd.mm / d.mm / d.m / dd.mm.yyyy, with valid ranges only. Text already inside an
// [[...]] review marker is left alone, so a reviewed copy is not marked twice.
const bodyDate = /(?<![\d.])(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?(?![\d.])/g

export function markBodyDates(body: string | null | undefined): string {
  return String(body ?? '').split(/(\[\[[^\]]*\]\])/g).map((chunk, index) => {
    if (index % 2 === 1) return chunk
    return chunk.replace(bodyDate, (match, day: string, month: string, _year: string | undefined, offset: number, whole: string) => {
      const d = Number(day), m = Number(month)
      if (d < 1 || d > 31 || m < 1 || m > 12) return match
      // A version number such as "גרסה 1.5" is not a date.
      if (/(?:גרסה|version|v)\s*$/i.test(whole.slice(0, offset))) return match
      return `[[לבדוק ${match}]]`
    })
  }).join('')
}

// The only payload used for confirm creates: drafts, copied copy, shifted timings.
export function planCopy(source: readonly CopyableEmail[], targetCourseId: string | number,
  existingKeys: readonly string[], shiftDays: number): CopyPlan {
  if (!Number.isSafeInteger(shiftDays)) throw new Error('הזזה בימים חייבת להיות מספר שלם.')
  const existing = new Set(existingKeys.map(String))
  const created: PlannedEmail[] = []
  const skipped: SkippedKey[] = []
  for (const email of source) {
    const key = String(email.key)
    if (existing.has(key)) {
      skipped.push({key, title: String(email.title ?? '')})
      continue
    }
    const problems: string[] = []
    const move = (value: CopyTiming) => {
      const date = asDate(value)
      if (!date) return null
      try {
        return shiftByDays(date, shiftDays).toISOString()
      } catch (error) {
        problems.push(error instanceof Error ? error.message : nonexistentLocalTime)
        return null
      }
    }
    const body = typeof email.body === 'string' ? email.body : ''
    const marked = markBodyDates(body)
    const oldSendAt = iso(email.sendAt), oldSendUntil = iso(email.sendUntil), oldNotBefore = iso(email.notBefore)
    const newSendAt = move(email.sendAt), newSendUntil = move(email.sendUntil), newNotBefore = move(email.notBefore)
    if (newSendAt && newSendUntil && Date.parse(newSendUntil) <= Date.parse(newSendAt)) problems.push(invalidWindow)
    const error = [...new Set(problems)].join(' ') || null
    created.push({
      key, title: String(email.title ?? ''), trigger: String(email.trigger),
      subject: String(email.subject ?? ''), body: marked,
      ctaLabel: email.ctaLabel ?? null, ctaUrl: email.ctaUrl ?? null,
      status: 'draft',
      oldSendAt, newSendAt, oldSendUntil, newSendUntil, oldNotBefore, newNotBefore,
      bodyMarked: marked !== body,
      error,
      // A failing item is visible in preview but is never ready to insert.
      data: error ? null : {
        course: targetCourseId, key, title: String(email.title ?? ''), trigger: email.trigger,
        status: 'draft', sendAt: newSendAt, sendUntil: newSendUntil, notBefore: newNotBefore,
        subject: String(email.subject ?? ''), body: marked,
        ctaLabel: email.ctaLabel ?? null, ctaUrl: email.ctaUrl ?? null,
      },
    })
  }
  return {created, skipped, shiftDays}
}

// One planned draft against one target row. Shared by replay detection and by
// the reconstruction of the plan that preceded a copy.
function matchesDraft(actual: CopyableEmail, item: PlannedEmail): boolean {
  const data = item.data
  if (!data) return false
  const text = (value: unknown) => value === null || value === undefined ? '' : String(value)
  if (text(actual.status) !== 'draft') return false
  return text(actual.key) === text(data.key)
    && text(actual.title) === text(data.title)
    && text(actual.trigger) === text(data.trigger)
    && text(actual.subject) === text(data.subject)
    && text(actual.body) === text(data.body)
    && text(actual.ctaLabel) === text(data.ctaLabel)
    && text(actual.ctaUrl) === text(data.ctaUrl)
    && iso(actual.sendAt) === iso(data.sendAt as CopyTiming)
    && iso(actual.sendUntil) === iso(data.sendUntil as CopyTiming)
    && iso(actual.notBefore) === iso(data.notBefore as CopyTiming)
}

// True only when every row the plan would create is already on the target with
// the exact draft a copy writes. Used for replay detection, never to plan writes.
export function isFullyCopied(created: readonly PlannedEmail[], target: readonly CopyableEmail[]): boolean {
  if (!created.length) return false
  const byKey = new Map(target.map(email => [String(email.key), email]))
  return created.every(item => {
    const actual = byKey.get(item.key)
    return actual !== undefined && matchesDraft(actual, item)
  })
}

// Target keys that this copy would write but that are not exact copies of its
// drafts. A pre-existing overlapping key with different content stays here;
// a key absent from the target was not there before the copy and stays out.
export function keysNotCopied(created: readonly PlannedEmail[], target: readonly CopyableEmail[]): string[] {
  const byKey = new Map(target.map(email => [String(email.key), email]))
  return created.filter(item => {
    const actual = byKey.get(item.key)
    return actual !== undefined && !matchesDraft(actual, item)
  }).map(item => item.key)
}

// Rebuild the plan preview saw before the copy: rows that now match the drafts
// were written by this copy, every other target key was already there.
export function planBeforeCopy(source: readonly CopyableEmail[], targetCourseId: string | number,
  target: readonly CopyableEmail[], shiftDays: number): CopyPlan {
  const requested = planCopy(source, targetCourseId, [], shiftDays)
  return planCopy(source, targetCourseId, keysNotCopied(requested.created, target), shiftDays)
}

// Preview returns this digest; confirm recomputes the plan and rejects a mismatch.
// It covers the source identity, its edit stamps, the target and everything the
// admin saw in the rows, including any error marker.
export function hashCopyPlan(plan: CopyPlan, source: readonly CopyableEmail[], targetCourseId: string | number): string {
  const fingerprint = JSON.stringify({
    source: source.map(email => [String(email.id ?? ''), iso(email.updatedAt)]),
    targetCourseId: String(targetCourseId),
    shiftDays: plan.shiftDays,
    created: plan.created.map(item => ({
      key: item.key, title: item.title, trigger: item.trigger,
      subject: item.subject, body: item.body,
      ctaLabel: item.ctaLabel, ctaUrl: item.ctaUrl,
      newSendAt: item.newSendAt, newSendUntil: item.newSendUntil, newNotBefore: item.newNotBefore,
      bodyMarked: item.bodyMarked, error: item.error, data: item.data,
    })),
    skipped: plan.skipped.map(item => item.key),
  })
  return createHash('sha256').update(fingerprint).digest('hex')
}
