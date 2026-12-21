import ts from 'typescript'
import sanitize from 'sanitize-html'
import {isExternalLink, canonicalLinkOrigin} from '../site/link-policy.ts'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {resolve, dirname} from 'node:path'
import {existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

// Exceptions identify one href expression, never an entire renderer file.
const exceptions = JSON.parse(readFileSync(new URL('./internal-link-exceptions.json', import.meta.url), 'utf8'))
export function inspectLinks(source, filename = 'fixture.tsx', allow = exceptions) {
  const tree = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const imports = new Map()
  for (const node of tree.statements) if (ts.isImportDeclaration(node) && node.importClause) {
    const sourceModule = node.moduleSpecifier.text
    if (node.importClause.name) imports.set(node.importClause.name.text, {module: sourceModule, imported: 'default'})
    const bindings = node.importClause.namedBindings
    if (bindings && ts.isNamespaceImport(bindings)) imports.set(bindings.name.text, {module: sourceModule, imported: '*'})
    if (bindings && ts.isNamedImports(bindings)) for (const item of bindings.elements) imports.set(item.name.text, {module: sourceModule, imported: item.propertyName?.text || item.name.text})
  }
  // Follow const aliases without executing source (including chained/local aliases).
  const aliases = new Map()
  const collectAliases = node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && (ts.isIdentifier(node.initializer) || ts.isPropertyAccessExpression(node.initializer))) aliases.set(node.name.text, node.initializer.getText(tree))
    ts.forEachChild(node, collectAliases)
  }
  collectAliases(tree)
  const importedBinding = name => {
    const seen = new Set()
    while (aliases.has(name) && !seen.has(name)) {seen.add(name); name = aliases.get(name)}
    return imports.get(name) || imports.get(name?.split('.')[0])
  }
  // Resolve only literal constants (and literal URL prefixes ending in a path)
  // without executing any source module. This covers existing fixed social URLs.
  const staticValue = (node, file = filename, sourceTree = tree, seen = new Set()) => {
    if (!node) return undefined
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const head = staticValue(node.left, file, sourceTree, seen)
      return head && /^https?:\/\/[^/?#@]+\//.test(head) ? head : undefined
    }
    if (!ts.isIdentifier(node) || seen.has(file + ':' + node.text)) return undefined
    seen.add(file + ':' + node.text)
    const scopes = []
    for (let parent = node.parent; parent; parent = parent.parent) if (ts.isBlock(parent)) scopes.push(...parent.statements)
    for (const statement of [...scopes, ...sourceTree.statements]) {
      if (ts.isVariableStatement(statement) && (statement.declarationList.flags & ts.NodeFlags.Const)) {
        for (const declaration of statement.declarationList.declarations) if (declaration.name.getText(sourceTree) === node.text) return staticValue(declaration.initializer, file, sourceTree, seen)
      }
      if (ts.isImportDeclaration(statement) && statement.moduleSpecifier.text.startsWith('.')) {
        const bindings = statement.importClause?.namedBindings
        const item = bindings && ts.isNamedImports(bindings) && bindings.elements.find(item => item.name.text === node.text)
        if (!item) continue
        const base = resolve(dirname(file), statement.moduleSpecifier.text)
        const target = [base, base + '.ts', base + '.tsx'].find(path => existsSync(path))
        if (!target) return undefined
        const importedTree = ts.createSourceFile(target, readFileSync(target, 'utf8'), ts.ScriptTarget.Latest, true)
        return staticValue(ts.factory.createIdentifier(item.propertyName?.text || item.name.text), target, importedTree, seen)
      }
    }
    return undefined
  }
  const errors = []
  const text = node => node?.getText(tree)
  const value = attr => attr?.initializer && (ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : attr.initializer)
  const literal = node => node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined
  const internal = node => {
    const fixed = literal(node)
    if (fixed !== undefined) return /^(?:\/(?![\/\\])|#|\?|mailto:|tel:)/i.test(fixed) && !/[\\\r\n\t]/.test(fixed)
    if (node && ts.isTemplateExpression(node)) return /^\/[a-zA-Z0-9_-]+\//.test(node.head.text)
    if (node && ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const prefix = literal(node.left)
      return prefix !== undefined && (/^(?:mailto:|tel:)/.test(prefix) || /^\/[a-zA-Z0-9_-]+[/?]/.test(prefix))
    }
    return false
  }
  const visit = node => {
    if (ts.isTemplateExpression(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isStringLiteral(node)) {
      const htmlSource = ts.isTemplateExpression(node) ? text(node) : node.text
      for (const match of htmlSource.matchAll(/<a\b[^>]*>/gi)) {
        const markup = match[0]
        // Reuse the installed HTML parser: attributes may be unquoted, entity
        // encoded, uppercase or data-*; source regexes do not match browser semantics.
        let attributes = {}
        sanitize(markup, {transformTags: {a: (tagName, attribs) => {
          attributes = {...attribs}
          return {tagName, attribs}
        }}})
        const {href, target} = attributes
        const rel = (attributes.rel || '').toLowerCase().split(/\s+/)
        const key = `${filename}:html:${href}`
        const dynamic = href?.includes('${')
        const external = isExternalLink(href, canonicalLinkOrigin)
        const secure = href !== undefined && !dynamic && !rel.includes('opener') && (external
          ? target === '_blank' && ['noopener', 'noreferrer'].every(token => rel.includes(token))
          : target === undefined || target === '_self')
        if (!secure && !allow[key]) errors.push({key, line: tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1})
      }
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = text(node.tagName), imported = importedBinding(tag)
      const attrs = node.attributes.properties
      const get = name => attrs.find(a => ts.isJsxAttribute(a) && a.name.getText(tree) === name)
      const href = get('href'), component = get('component')
      const anchor = tag === 'a' || imported?.module === 'next/link' || imported?.module.startsWith('@mui/material') && (href || attrs.some(ts.isJsxSpreadAttribute) || literal(value(component)) === 'a' || importedBinding(text(value(component)))?.module === 'next/link') || literal(value(component)) === 'a'
      // All href-bearing custom components must also have a reviewed boundary.
      const trusted = imported && /(?:learner-link|back-to|portal-frame|catalog-action|lesson-navigation|not-found-content)$/.test(imported.module)
      if (get('dangerouslySetInnerHTML') && !['script','style'].includes(tag)) {
        const injection = text(value(get('dangerouslySetInnerHTML')))
        if (!(filename === 'site/article-pages.tsx' && injection === '{__html: articleHTML(article.body, assets)}')) errors.push({key: `${filename}:unreviewed HTML injection:${injection}`, line: tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1})
      }
      const navigationalSpread = attrs.some(ts.isJsxSpreadAttribute) && /(?:Link|Anchor|Route|Button)$/.test(tag) && !trusted
      if ((anchor || href && !trusted || navigationalSpread) && tag !== 'link') {
        const expression = value(href), expr = text(expression)
        const key = `${filename}:${tag}:${expr || '<spread>'}`
        const policies = attrs.filter(ts.isJsxSpreadAttribute).filter(a => {
          const call = a.expression
          const binding = ts.isCallExpression(call) && imports.get(text(call.expression))
          return binding?.imported === 'publicLinkProps' && /(?:^|\/)link-policy(?:\.ts)?$/.test(binding.module) && (text(call.arguments[0]) === expr || !href && text(call.arguments[0]) === 'props.href' && attrs.some(a => ts.isJsxSpreadAttribute(a) && text(a.expression) === 'props'))
        })
        const lastPolicy = policies.at(-1)
        const policySafe = lastPolicy && attrs.slice(attrs.indexOf(lastPolicy) + 1).every(a => !ts.isJsxSpreadAttribute(a) && !['target','rel','href'].includes(a.name.getText(tree)))
        const spread = attrs.some(ts.isJsxSpreadAttribute)
        const target = literal(value(get('target'))), rel = literal(value(get('rel')))
        const fixed = staticValue(expression)
        let externalFixed = false
        try {
          const parsed = new URL(fixed)
          externalFixed = /^https?:$/.test(parsed.protocol) && !(parsed.hostname === 'gameofcreation.tech' && !parsed.port)
        } catch { /* Dynamic URLs require the policy boundary. */ }
        const fixedSafe = externalFixed && target === '_blank' && ['noopener','noreferrer'].every(token => rel?.split(/\s+/).includes(token)) && !rel?.toLowerCase().split(/\s+/).includes('opener') && !spread
        if (!policySafe && !fixedSafe && !(internal(expression) && !spread && (!get('target') || target === '_self')) && !(allow[key] && !spread && (!get('target') || target === '_self'))) {
          errors.push({key, line: tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1})
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return errors
}
export function auditRepository() {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {timeout: 60000, encoding: 'utf8'}).trim().split('\n')
  const failures = []
  for (const file of new Set(files)) {
    if (/^(?:node_modules|tests|emails|content\/articles|landing\/legacy)\//.test(file) || file.startsWith('app/(payload)/admin/') || file.startsWith('ops/qa/')) continue
    if (/\.(?:tsx?|jsx?|mjs|cjs)$/.test(file)) failures.push(...inspectLinks(readFileSync(file, 'utf8'), file))
    if (file.startsWith('public/') && /\.(?:html?|svg|[cm]?js)$/.test(file) && /<a\b|createElement\s*\(\s*['"]a['"]|\.href\s*=/i.test(readFileSync(file, 'utf8'))) failures.push({key: `${file}: navigational public asset requires a reviewed renderer`, line: 1})
  }
  return failures
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const errors = auditRepository()
  if (errors.length) {console.error(JSON.stringify(errors, null, 2)); process.exitCode = 1}
  else console.log('PASS public link AST inventory')
}
