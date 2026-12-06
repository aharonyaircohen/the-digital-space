// Asia/Jerusalem wall-time arithmetic using Intl only (no external tz data).
// Handles DST gaps and overlaps explicitly instead of assuming a fixed offset.
import {fail} from './errors.mjs'

export const JERUSALEM = 'Asia/Jerusalem'

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_RE = /^(\d{2}):(\d{2})$/
const formatter = new Intl.DateTimeFormat('en-US', {
  timeZone: JERUSALEM,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  hourCycle: 'h23',
})

function pad(value, width = 2) {
  return String(value).padStart(width, '0')
}

export function isoDate(year, month, day) {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`
}

export function parseDate(value, code = 'INVALID_DATE') {
  if (typeof value !== 'string') fail(code)
  const match = DATE_RE.exec(value)
  if (!match) fail(code)
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const probe = new Date(Date.UTC(year, month - 1, day))
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) fail(code)
  return {year, month, day, iso: isoDate(year, month, day)}
}

export function parseTime(value, code = 'INVALID_TIME') {
  if (typeof value !== 'string') fail(code)
  const match = TIME_RE.exec(value)
  if (!match) fail(code)
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) fail(code)
  return {hour, minute, text: `${pad(hour)}:${pad(minute)}`}
}

export function zonedParts(instant) {
  const date = instant instanceof Date ? instant : new Date(instant)
  if (Number.isNaN(date.getTime())) fail('WALL_TIME_INVALID')
  const parts = Object.fromEntries(formatter.formatToParts(date).filter(part => part.type !== 'literal').map(part => [part.type, part.value]))
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second),
    date: isoDate(Number(parts.year), Number(parts.month), Number(parts.day)),
    time: `${parts.hour}:${parts.minute}`,
  }
}

export function zonedOffsetMinutes(instant) {
  const parts = zonedParts(instant)
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
  return Math.round((asUtc - new Date(instant).getTime()) / 60_000)
}

// Resolve a Jerusalem wall clock date+time to exactly one instant.
// Rejects a nonexistent time (spring-forward gap) and a repeated time (fall-back overlap).
export function resolveWallTime(dateValue, timeValue, code = 'WALL_TIME_INVALID') {
  const date = parseDate(dateValue, code)
  const time = parseTime(timeValue, code)
  const target = Date.UTC(date.year, date.month - 1, date.day, time.hour, time.minute)
  const offsets = new Set()
  for (const hours of [-36, 0, 36]) offsets.add(zonedOffsetMinutes(new Date(target + hours * 3_600_000)))
  const matches = []
  for (const offset of offsets) {
    const timestamp = target - offset * 60_000
    const parts = zonedParts(new Date(timestamp))
    if (parts.date === date.iso && parts.hour === time.hour && parts.minute === time.minute) matches.push(timestamp)
  }
  const unique = [...new Set(matches)].sort((a, b) => a - b)
  if (unique.length === 0) fail('WALL_TIME_GAP')
  if (unique.length > 1) fail('WALL_TIME_AMBIGUOUS')
  return new Date(unique[0])
}

export function addCalendarDays(dateValue, days) {
  const date = parseDate(dateValue)
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days))
  return isoDate(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate())
}

export function calendarDaysBetween(fromDate, toDate) {
  const from = parseDate(fromDate)
  const to = parseDate(toDate)
  return Math.round((Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day)) / 86_400_000)
}

export function toIso(instant) {
  return instant instanceof Date ? instant.toISOString() : new Date(instant).toISOString()
}

export function normalizeTimestamp(value) {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) fail('WALL_TIME_INVALID')
  return date.toISOString()
}

// Deterministic Jerusalem display, e.g. "2026-12-07 21:00 (UTC+2)".
export function formatJerusalem(instant) {
  const date = instant instanceof Date ? instant : new Date(instant)
  const parts = zonedParts(date)
  const offset = zonedOffsetMinutes(date)
  const sign = offset >= 0 ? '+' : '-'
  const absolute = Math.abs(offset)
  const label = absolute % 60 === 0 ? `${sign}${absolute / 60}` : `${sign}${Math.floor(absolute / 60)}:${pad(absolute % 60)}`
  return `${parts.date} ${parts.time} (UTC${label})`
}

export function formatJerusalemShort(instant) {
  const parts = zonedParts(instant)
  return `${Number(parts.day)}.${Number(parts.month)} ${parts.time}`
}

export function weekdayHebrew(dateValue) {
  const date = parseDate(dateValue)
  const weekday = new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay()
  return ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'][weekday]
}

// Shift a saved instant by a whole Jerusalem calendar-day offset while keeping its wall clock time.
// Preserves seconds and milliseconds from the original instant.
export function shiftInstantByCalendarDays(instant, fromStart, toStart) {
  const date = instant instanceof Date ? instant : new Date(instant)
  if (Number.isNaN(date.getTime())) fail('WALL_TIME_INVALID')
  const offsetDays = calendarDaysBetween(fromStart, toStart)
  const parts = zonedParts(date)
  const newDate = addCalendarDays(parts.date, offsetDays)
  const base = resolveWallTime(newDate, `${pad(parts.hour)}:${pad(parts.minute)}`)
  return new Date(base.getTime() + parts.second * 1000 + date.getUTCMilliseconds()).toISOString()
}
