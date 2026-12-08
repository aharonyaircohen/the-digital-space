import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import { hasRawColorValue } from './color-literal-ratchet.mjs'

// The final audit found no remaining literals in either public component tree.
// Include previously zero-literal files and future additions in the same empty ratchet.
function componentFiles(directory) {
  return readdirSync(new URL('../' + directory, import.meta.url), { withFileTypes: true }).flatMap(entry => {
    const path = `${directory}/${entry.name}`
    return entry.isDirectory() ? componentFiles(path) : /\.tsx?$/.test(entry.name) ? [path] : []
  })
}
const files = [...componentFiles('app/(learner)'), ...componentFiles('app/(landing)')]

// TypeScript parses JS escapes and ignores comments/identifiers. Inspect every string
// (including template spans) so palettes and responsive style objects need no special cases.
function rawComponentColors(source) {
  const ast = ts.createSourceFile('artwork.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const colors = []
  function visit(node) {
    if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && hasRawColorValue(node.text)) colors.push(node.text)
    ts.forEachChild(node, visit)
  }
  visit(ast)
  return colors
}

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
  const expected = {'focus-fallback':'#936513', 'paper-focus-fallback':'#8c482b',
    'lesson-selected-fallback':'#deeee3', 'lesson-selected-hover-fallback':'#d4e9da',
    'lesson-disabled-fallback':'#e4ece7', 'lesson-disabled-ink-fallback':'#41635b', 'lesson-badge-fallback':'#e3eeeb',
    'watch-start':'#254847', 'watch-end':'#142a2a', 'watch-ring':'#87a9a0', 'watch-ring-near':'#87a9a01a', 'watch-ring-far':'#87a9a010'}
  for (const section of [css.split('[data-light]')[0], css.split('[data-light]')[1]]) {
    for (const [role, value] of Object.entries(expected)) assert.ok(section.includes(`--learner-${role}:${value};`), role)
  }
})
