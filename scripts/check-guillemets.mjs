#!/usr/bin/env node
// Visitor-facing source check: no literal or escaped guillemets in authored
// copy, seed/import sources, runtime renderers or email templates.
// Admin, infrastructure and internal comments are deliberately outside scope.
import {readdirSync, readFileSync, statSync} from 'node:fs'
import ts from 'typescript'
import {join, relative} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'

const OPEN = String.fromCharCode(0xAB)
const CLOSE = String.fromCharCode(0xBB)
// Owned content boundaries, not a repository-wide punctuation policy.
const PUBLIC_ROOTS = ['site/', 'landing/', 'courses/', 'content/', 'public/',
  'app/(learner)/', 'app/(landing)/', 'app/offline/', 'app/emails/', 'pwa/', 'emails/templates/', 'staging/content/']
const SEED_SOURCE = /^(?:deployment|staging)\/(?:.*\/)?(?:seed[^/]*|import[^/]*|chronic-dehydration-(?:76-body|source|76-patches))\.(?:ts|mjs|json|md)$/i
const EMAIL_SOURCE = /^emails\/(?:render|copy-set|masa-cycle2|seed-[^/]+)\.(?:ts|html|json)$/i
const SOURCE_EXT = /\.(?:ts|tsx|js|jsx|mjs|cjs|json|css|html|txt|md)$/i
const SKIP_DIRS = new Set(['.git', 'node_modules', 'docs', 'tests', 'baselines', 'coverage'])
const INTERNAL_PATH = /(?:^|\/)(?:admin|infrastructure|__tests__)(?:\/|\.)|(?:^|\/)[^/]*\.(?:test|spec)\./i

function visitorSource(path) {
  return !INTERNAL_PATH.test(path) && SOURCE_EXT.test(path) &&
    (PUBLIC_ROOTS.some(root => path.startsWith(root)) || SEED_SOURCE.test(path) || EMAIL_SOURCE.test(path) ||
      ['app/global-error.tsx', 'app/global-not-found.tsx', 'staging/chronic-dehydration-disclaimer.mjs'].includes(path))
}

// Parse comments as syntax so URLs and comment-like characters inside copy are
// still checked. Preserve newlines and offsets for actionable file:line output.
function withoutComments(source, file) {
  const ranges = new Map()
  if (/\.[cm]?[jt]sx?$/.test(file)) {
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
    const visibleRanges = []
    function visit(node) {
      if (ts.isJsxText(node) || ts.isStringLiteralLike(node) ||
        [ts.SyntaxKind.TemplateHead, ts.SyntaxKind.TemplateMiddle, ts.SyntaxKind.TemplateTail,
          ts.SyntaxKind.RegularExpressionLiteral].includes(node.kind)) {
        visibleRanges.push([ts.isJsxText(node) ? node.pos : node.getStart(ast), node.end])
      }
      // JSX expression braces can own comments without a child expression.
      const jsxComments = ts.isJsxExpression(node)
        ? [...(ts.getLeadingCommentRanges(source, node.getStart(ast) + 1) || []),
          ...(ts.getTrailingCommentRanges(source, node.getStart(ast) + 1) || [])] : []
      for (const range of [...jsxComments, ...(ts.getLeadingCommentRanges(source, node.pos) || []),
        ...(ts.getTrailingCommentRanges(source, node.end) || [])]) ranges.set(range.pos, range.end)
      ts.forEachChild(node, visit)
    }
    visit(ast)
    // Raw comment-range APIs do not know JSX/template lexical context. A range
    // overlapping an actual text token is content, never an internal comment.
    for (const [start,end] of ranges) {
      if (visibleRanges.some(([a,b]) => start < b && end > a)) ranges.delete(start)
    }
  } else {
    const pattern = /\.(?:html|md)$/.test(file) ? /<!--[\s\S]*?-->/g :
      /\.css$/.test(file) ? /\/\*[\s\S]*?\*\//g : null
    if (pattern) for (const match of source.matchAll(pattern)) ranges.set(match.index, match.index + match[0].length)
  }
  let result = source
  for (const [start, end] of [...ranges].sort((a,b) => b[0]-a[0])) {
    result = result.slice(0,start) + result.slice(start,end).replace(/[^\r\n]/g,' ') + result.slice(end)
  }
  return result
}

const amp = String.fromCharCode(38)
const semi = String.fromCharCode(59)
const slash = String.fromCharCode(92)
const escapedForms = [
  slash + 'u00ab', slash + 'u00BB', slash + 'xAB', slash + 'x' + 'bb',
  amp + 'laquo' + semi, amp + 'raquo' + semi,
  amp + '#171' + semi, amp + '#187' + semi,
  amp + '#xAB' + semi, amp + '#xBB' + semi,
]
const escapePattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const numericEntity = amp + '#(?:0*(?:171|187)|x0*(?:ab|bb))' + semi
const bracedUnicode = /\\u\{0*(?:ab|bb)\}/.source
const escaped = new RegExp([...escapedForms.map(escapePattern), numericEntity, bracedUnicode].join('|'), 'gi')

function skipPath(name) {
  return SKIP_DIRS.has(name) || name.startsWith('.next') || name === '.ci-proof' || name.endsWith('-work')
}

export function findGuillemets(root) {
  const findings = []
  function walk(dir) {
    for (const entry of readdirSync(dir)) {
      if (skipPath(entry)) continue
      const full = join(dir, entry)
      const stats = statSync(full)
      if (stats.isDirectory()) {
        walk(full)
      } else if (stats.isFile()) {
        const rel = relative(root, full).split('\\').join('/')
        if (!visitorSource(rel)) continue
        const lines = withoutComments(readFileSync(full, 'utf8'), rel).split(/\r?\n/)
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].includes(OPEN) || lines[i].includes(CLOSE)) findings.push({file: rel, line: i + 1, form: 'literal'})
          if (escaped.test(lines[i])) findings.push({file: rel, line: i + 1, form: 'escaped'})
          escaped.lastIndex = 0
        }
      }
    }
  }
  walk(root)
  return findings
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = pathToFileURL(fileURLToPath(new URL('..', import.meta.url))).pathname
  const findings = findGuillemets(root)
  if (findings.length) {
    // File:line only; never print source content or secrets.
    console.error('FAIL guillemets in visitor-facing source: ' +
      findings.map(item => `${item.file}:${item.line} (${item.form})`).join(', '))
    process.exitCode = 1
  } else {
    console.log('PASS no literal or escaped guillemets in visitor-facing source')
  }
}
