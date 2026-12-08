import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import { hasRawColorValue } from './color-literal-ratchet.mjs'

const files = ['app/(learner)/_components/course-art.ts', 'app/(learner)/_components/public-course-preview.tsx', 'app/(learner)/learn/preview/_components/synthetic-course-art.tsx', 'app/(learner)/_components/youtube-player.tsx']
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

test('learner artwork has no raw colors (empty allowlist)', () => {
  for (const file of files) {
    const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8')
    assert.deepEqual(rawComponentColors(source), [], file)
  }
})

test('artwork guard rejects raw colors in component strings with the shared CSS detector', () => {
  for (const color of ['#abc', '#abcd', '#aabbcc', '#aabbccdd', 'rgb(1 2 3)', 'rgba(1,2,3,.2)', 'hsl(0 1% 2%)', 'hsla(0,1%,2%,.3)', 'red', 'oklch(50% 0.1 120)', 'color(srgb 1 0 0)', String.raw`r\65 d`]) {
    for (const source of [ `const palette = [${JSON.stringify(color)}]`, `<stop stopColor={${JSON.stringify(color)}} />`, `const style = {bgcolor: {xs: ${JSON.stringify(color)}}}`, 'const gradient = `linear-gradient(' + color.replaceAll('\\', '\\\\') + ', ${token})`' ]) {
      assert.equal(rawComponentColors(source).length, 1, source)
    }
  }
})

test('artwork guard permits semantic references, SVG resources, comments and identifiers', () => {
  for (const value of ['var(--red)', 'currentColor', 'transparent', 'url(#abc)', 'url("#red")', 'text.primary', 'color-mix(in srgb, var(--ink), transparent)']) {
    assert.deepEqual(rawComponentColors(`const style = ${JSON.stringify(value)}`), [], value)
  }
  assert.deepEqual(rawComponentColors('// red #abc\nconst red = token'), [])
})
