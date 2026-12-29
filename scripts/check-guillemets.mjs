#!/usr/bin/env node
// Visitor-facing source check: no literal or escaped guillemets in authored
// copy, seed/import sources, runtime renderers or email templates.
// Narrow exclusions: tests/, docs/, root docs and binary/baseline artifacts.
import {readdirSync, readFileSync, statSync} from 'node:fs'
import {join, relative} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'

const OPEN = String.fromCharCode(0xAB)
const CLOSE = String.fromCharCode(0xBB)
const SKIP_DIRS = new Set(['.git', 'node_modules', 'docs', 'tests', '.ci-proof', 'baselines', 'coverage',
  '.next', '.next-proof', '.next-proof-admin-reconcile', '.next-review-reverted'])
const SOURCE_EXT = /\.(?:ts|tsx|js|jsx|mjs|cjs|json|css|html|txt|md|sql|ya?ml|sh)$/i
const SKIP_FILES = /^(?:package-lock\.json|README\.md|NEW-STRINGS\.md|UX-.*\.md|.*\.tsbuildinfo|.*\.map|.*\.log|.*\.snap)$/i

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
  return SKIP_DIRS.has(name) || name.startsWith('.next-proof-') || name.endsWith('-work')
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
      } else if (stats.isFile() && SOURCE_EXT.test(entry) && !SKIP_FILES.test(entry)) {
        const rel = relative(root, full).split('\\').join('/')
        const lines = readFileSync(full, 'utf8').split(/\r?\n/)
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
