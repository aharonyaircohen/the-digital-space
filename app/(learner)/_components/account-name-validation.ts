/**
 * Source of truth for the learner's editable display name.
 *
 * Pure and dependency-free so the server route and the client editor share the
 * exact same rules, and so `node --test` can import it directly. Never use a
 * blanket Unicode script property for Hebrew: \p{Script=Hebrew} also matches
 * Hebrew punctuation (maqaf/geresh/gershayim), which must not count as letters.
 */

export const displayNameMaxCodePoints = 60

export type DisplayNameErrorCode = 'invalid-type' | 'empty' | 'too-long' | 'invalid-characters'

export type DisplayNameResult =
  | { ok: true; value: string }
  | { ok: false; code: DisplayNameErrorCode }

const reject: DisplayNameResult = { ok: false, code: 'invalid-characters' }
const invalidType: DisplayNameResult = { ok: false, code: 'invalid-type' }
const empty: DisplayNameResult = { ok: false, code: 'empty' }
const tooLong: DisplayNameResult = { ok: false, code: 'too-long' }

// C0 controls, DEL and C1 controls are refused BEFORE any trimming, so a
// newline/tab/NUL can never be smuggled in by trimming it away.
const controlCharacters = /[\u0000-\u001F\u007F-\u009F]/u

// Explicit Hebrew letter range; U+05F3/U+05F4 are separators, not letters.
function isHebrewLetter(char: string): boolean {
  return char >= '\u05D0' && char <= '\u05EA'
}

// Latin script letters only (accented Latin letters stay allowed); combining
// marks are Inherited, so they are never accepted by this check.
function isLatinLetter(char: string): boolean {
  return /\p{Script=Latin}/u.test(char) && /\p{Alphabetic}/u.test(char)
}

function isLetter(char: string | undefined): boolean {
  if (char === undefined) return false
  return isHebrewLetter(char) || isLatinLetter(char)
}

const latinMark = /[\u0300-\u036F]/u
// Hebrew points/diacritics, deliberately excluding U+05BE (maqaf) and the
// geresh/gershayim punctuation pair.
const hebrewMark = /[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/u

const separators = new Set(['-', "'", '\u05F3', '\u05F4'])

function asciiTrimAndCollapse(raw: string): string {
  // Only U+0020 is trimmed/collapsed. Other whitespace (NBSP, line
  // separators, zero-width space) is left in place and rejected below.
  let start = 0
  let end = raw.length
  while (start < end && raw[start] === ' ') start += 1
  while (end > start && raw[end - 1] === ' ') end -= 1
  return raw.slice(start, end).replace(/ {2,}/g, ' ')
}

/** Validate an unknown input and return the canonical trimmed value. */
export function validateDisplayName(input: unknown): DisplayNameResult {
  if (typeof input !== 'string') return invalidType
  if (controlCharacters.test(input)) return reject

  const cleaned = asciiTrimAndCollapse(input)
  const points = Array.from(cleaned)
  if (points.length === 0) return empty
  if (points.length > displayNameMaxCodePoints) return tooLong

  let lastBaseLetter: string | undefined
  for (let index = 0; index < points.length; index += 1) {
    const char = points[index]
    const previous = points[index - 1]
    const next = points[index + 1]

    if (isLetter(char)) {
      lastBaseLetter = char
      continue
    }

    if (char === ' ') continue

    // Marks may stack on the most recent permitted base letter, but never
    // appear on their own or after a rejected base from another script.
    if (latinMark.test(char)) {
      if (lastBaseLetter !== undefined && isLatinLetter(lastBaseLetter)) continue
      return reject
    }
    if (hebrewMark.test(char)) {
      if (lastBaseLetter !== undefined && isHebrewLetter(lastBaseLetter)) continue
      return reject
    }

    // Hyphen, apostrophe and Hebrew geresh/gershayim are only allowed between
    // letters. Leading/trailing/doubled punctuation is malformed.
    if (separators.has(char)) {
      if (isLetter(previous) && isLetter(next)) continue
      return reject
    }

    // Digits, angle brackets/markup, emoji, other scripts and any unknown
    // character fall through here and are refused.
    return reject
  }

  return { ok: true, value: cleaned }
}
