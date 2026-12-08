import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { literalColorDeclarations, unexpectedColorDeclarations } from './color-literal-ratchet.mjs'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const allowlist = JSON.parse(read('./marketing-color-allowlist.json'))
const design = read('../public/courses/masa-banishima/design.css')

test('marketing raw-color ratchet: only explicitly deferred declarations remain', () => {
  assert.deepEqual(unexpectedColorDeclarations(design, allowlist), [])
})

test('ratchet rejects new colors, reused colors and extra occurrences; permits shrink', () => {
  const css = '.a{color:#abc}'
  const allowed = literalColorDeclarations(css)
  assert.deepEqual(unexpectedColorDeclarations(css, allowed), [])
  assert.deepEqual(unexpectedColorDeclarations('', allowed), [])
  for (const extra of [css, '.b{color:#abc}', '.a{color:#abcdef}', '.a{color:hsl(0 0% 0%)}']) {
    assert.equal(unexpectedColorDeclarations(css + extra, allowed).length, 1)
  }
})

test('ratchet inspects nested rules and alpha/functions while ignoring comments and IDs', () => {
  assert.deepEqual(literalColorDeclarations('/* .a{color:#abc} */ #abc{color:var(--ink)}'), {})
  for (const color of ['#abc', '#abcd', '#abcdef', '#abcdef01', 'rgb(0 0 0)', 'rgba(0,0,0,.2)', 'hsl(0 0% 0%)', 'hsla(0,0%,0%,.2)']) {
    assert.equal(Object.keys(literalColorDeclarations(`@media(min-width:1px){#abc{color:${color}}}`)).length, 1)
  }
})
