import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  displayNameMaxCodePoints,
  validateDisplayName,
} from '../app/(learner)/_components/account-name-validation.ts'

const accept = (input, expected = input) => assert.deepEqual(validateDisplayName(input), { ok: true, value: expected })
const refuse = (input, code) => assert.deepEqual(validateDisplayName(input), { ok: false, code })

test('valid Hebrew, Latin, mixed and punctuated names are accepted', () => {
  accept('שלום עולם')
  accept('Jean-Luc')
  accept("O'Brien")
  accept('שלום עולם', 'שלום עולם')
  accept('בן׳גוריון')
  accept('א״ב')
  accept('ד״ר שלום')
  accept('José')
  accept('e\u0301')
  accept('שָׁלום')
  accept('MZN רחל') // Latin + Hebrew letters and spaces only
  accept('א'.repeat(displayNameMaxCodePoints))
})

test('trim and internal-space collapse produce the canonical stored value', () => {
  accept('  שלום   עולם  ', 'שלום עולם')
  accept('\u0020\u0020Jean-Luc\u0020', 'Jean-Luc')
  assert.equal(validateDisplayName('שלום עולם').value.length, 9)
})

test('empty and over-long names are refused by code-point count', () => {
  refuse('', 'empty')
  refuse('   ', 'empty')
  refuse('א'.repeat(61), 'too-long')
  // Code points, not UTF-16 units: 60 accented Latin letters are still valid.
  accept('é'.repeat(60))
  refuse('é'.repeat(61), 'too-long')
})

test('control characters are rejected before trimming', () => {
  for (const input of ['שלום\n', '\tשלום', 'שלום\r', 'ש\0לום', 'שלום\u0085', '\u001fשלום']) {
    refuse(input, 'invalid-characters')
  }
})

test('markup, emoji, other scripts, digits and stray whitespace are refused', () => {
  refuse('<b>שלום</b>', 'invalid-characters')
  refuse('&lt;שלום&gt;', 'invalid-characters')
  refuse('שלום 😀', 'invalid-characters')
  refuse('Привет', 'invalid-characters')
  refuse('Γειά', 'invalid-characters')
  refuse('مرحبا', 'invalid-characters')
  refuse('שלום2', 'invalid-characters')
  refuse('שלום\u00A0עולם', 'invalid-characters')
  refuse('שלום\u200Bעולם', 'invalid-characters')
  refuse('שלום\u2028עולם', 'invalid-characters')
})

test('malformed Hebrew/Latin punctuation is refused between-non-letters', () => {
  for (const input of ["'שלום", "שלום'", '-שלום', 'שלום-', 'שלום--עולם', "שלום''עולם",
    '׳שלום', 'שלום׳', 'שלום׳׳', 'שלום׳ עולם', 'א״', '״א', 'א-׳ב', 'a\u0301׳b']) {
    refuse(input, 'invalid-characters')
  }
  accept('שלום-עולם')
  accept("שלום'עולם")
})

test('combining marks need a permitted base of their own script', () => {
  refuse('\u0301', 'invalid-characters')
  refuse('Привет\u0301', 'invalid-characters')
  refuse('שלום\u0301', 'invalid-characters')
  refuse('Jean\u05B0', 'invalid-characters')
})

test('unknown data types are refused, never coerced', () => {
  for (const input of [null, undefined, 12, {}, ['שלום'], true]) {
    refuse(input, 'invalid-type')
  }
})

test('validation does not use a blanket Hebrew script property that admits punctuation', () => {
  const source = readFileSync(new URL('../app/(learner)/_components/account-name-validation.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /\\p\{Script\s*=\s*Hebrew\}/u)
  assert.doesNotMatch(source, /\\p\{Script\s*=\s*Common\}/u)
  assert.doesNotMatch(source, /\\p\{Script\s*=\s*Inherited\}/u)
  assert.match(source, /\\p\{Script=Latin\}/u)
  assert.match(source, /u05D0/)
  assert.match(source, /controlCharacters\.test/)
})
