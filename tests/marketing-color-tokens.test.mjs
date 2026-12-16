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


test('ratchet rejects named colors and modern color functions in migrated selectors', () => {
  for (const color of ['red', 'rebeccapurple', 'DarkSlateGray', 'hwb(0 0% 0%)', 'lab(50% 0 0)', 'lch(50% 10 120)', 'oklab(50% 0 0)', 'oklch(50% 0.1 120)', 'color(srgb 1 0 0)', 'device-cmyk(0 1 1 0)', 'color-mix(in srgb, red, var(--ink))']) {
    assert.equal(unexpectedColorDeclarations(`.hero-sub{color:${color}}`, {}).length, 1, color)
  }
})

test('ratchet permits contextual keywords and semantic variable references', () => {
  for (const color of ['transparent', 'currentColor', 'inherit', 'initial', 'unset', 'revert', 'revert-layer', 'var(--red)', 'color-mix(in srgb, var(--ink), transparent)']) {
    assert.deepEqual(unexpectedColorDeclarations(`.hero-sub{color:${color}}`, {}), [], color)
  }
})


test('ratchet inspects declarations beside nested conditional and selector rules', () => {
  for (const css of [
    '.hero-sub{color:red; @media (width > 600px){font-size:2rem}}',
    '.hero-sub{color:#ff0000; &:hover{opacity:.9}}',
    '.hero-sub{color:var(--ink); &:hover{color:red}}',
    '@supports(display:grid){.hero-sub{color:red; @media(width > 600px){color:blue}}}',
  ]) assert.ok(unexpectedColorDeclarations(css, {}).length > 0, css)
  const allowed = literalColorDeclarations('.hero-sub{color:red}')
  assert.equal(unexpectedColorDeclarations('@media(width > 600px){.hero-sub{color:red}}', allowed).length, 1)
})


test('ratchet decodes CSS escapes in colors/functions while preserving token references', () => {
  for (const color of [String.raw`r\65 d`, String.raw`r\67 b(255 0 0)`, String.raw`\000072ed`, String.raw`\red`, String.raw`o\6b lch(50% 0.1 120)`]) {
    assert.equal(unexpectedColorDeclarations(`.hero-sub{color:${color}}`, {}).length, 1, color)
  }
  for (const color of [String.raw`var(--r\65 d)`, String.raw`\74 ransparent`, String.raw`current\43 olor`]) {
    assert.deepEqual(unexpectedColorDeclarations(`.hero-sub{color:${color}}`, {}), [], color)
  }
})
