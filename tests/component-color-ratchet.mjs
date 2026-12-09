import { readdirSync } from 'node:fs'
import ts from 'typescript'
import { hasRawColorValue } from './color-literal-ratchet.mjs'

export function componentFiles(directory) {
  return readdirSync(new URL('../' + directory, import.meta.url), { withFileTypes: true }).flatMap(
    (entry) => {
      const path = `${directory}/${entry.name}`
      return entry.isDirectory() ? componentFiles(path) : /\.tsx?$/.test(entry.name) ? [path] : []
    },
  )
}
// TypeScript parses JS escapes and ignores comments/identifiers. Inspect every string
// (including template spans) so palettes and responsive style objects need no special cases.
export function rawComponentColors(source) {
  const ast = ts.createSourceFile(
    'component.tsx',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  )
  const colors = []
  function visit(node) {
    if (
      (ts.isStringLiteralLike(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node)) &&
      hasRawColorValue(node.text)
    )
      colors.push(node.text)
    ts.forEachChild(node, visit)
  }
  visit(ast)
  return colors
}
