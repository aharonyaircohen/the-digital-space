import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { componentFiles, rawComponentColors } from './component-color-ratchet.mjs'

// The final audit found no remaining literals in either public component tree.
// Include previously zero-literal files and future additions in the same empty ratchet.
const files = [...componentFiles('app/(learner)'), ...componentFiles('app/(landing)')]

test('public and learner components have no raw colors (empty allowlist)', () => {
  for (const file of files) {
    const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8')
    assert.deepEqual(rawComponentColors(source), [], file)
  }
})

test('component guard rejects raw colors in component strings with the shared CSS detector', () => {
  for (const color of ['#abc', '#abcd', '#aabbcc', '#aabbccdd', 'rgb(1 2 3)', 'rgba(1,2,3,.2)', 'hsl(0 1% 2%)', 'hsla(0,1%,2%,.3)', 'red', 'oklch(50% 0.1 120)', 'color(srgb 1 0 0)', String.raw`r\65 d`]) {
    for (const source of [ `const palette = [${JSON.stringify(color)}]`, `<stop stopColor={${JSON.stringify(color)}} />`, `const style = {bgcolor: {xs: ${JSON.stringify(color)}}}`, 'const gradient = `linear-gradient(' + color.replaceAll('\\', '\\\\') + ', ${token})`' ]) {
      assert.equal(rawComponentColors(source).length, 1, source)
    }
  }
})

test('component guard permits semantic references, SVG resources, comments and identifiers', () => {
  for (const value of ['var(--red)', 'currentColor', 'transparent', 'url(#abc)', 'url("#red")', 'text.primary', 'color-mix(in srgb, var(--ink), transparent)']) {
    assert.deepEqual(rawComponentColors(`const style = ${JSON.stringify(value)}`), [], value)
  }
  assert.deepEqual(rawComponentColors('// red #abc\nconst red = token'), [])
})

// Fixed fallback values are deliberately independent of shell remapping.
test('learner control fallback and watch roles retain both explicit theme mappings', () => {
  const css = readFileSync(new URL('../app/tokens.css', import.meta.url), 'utf8')
  const expected = {'focus-fallback':'#f0b972', 'paper-focus-fallback':'#2a4d9c',
    'lesson-selected-fallback':'#dfe6f5', 'lesson-selected-hover-fallback':'#d3ddf2',
    'lesson-disabled-fallback':'#e3e7f0', 'lesson-disabled-ink-fallback':'#4c5675', 'lesson-badge-fallback':'#e6ebf7',
    'watch-start':'#111a35', 'watch-end':'#1b274c', 'watch-ring':'#9db6e3', 'watch-ring-near':'#9db6e31a', 'watch-ring-far':'#9db6e310'}
  for (const section of [css.split('[data-light]')[0], css.split('[data-light]')[1]]) {
    for (const [role, value] of Object.entries(expected)) assert.ok(section.includes(`--learner-${role}:${value};`), role)
  }
})
