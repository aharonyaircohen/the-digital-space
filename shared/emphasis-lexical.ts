import {legacyClose, legacyOpen} from './emphasis.ts'

// Lexical text-format bit 1 (bold). Migrated guillemet spans carry this bit and
// render through the single .text-emphasis token.
export const BOLD_FORMAT = 1

export type LexicalNode = {
  type?: string
  text?: string
  format?: number
  children?: LexicalNode[]
  [key: string]: unknown
}
export type LexicalDocument = {root?: LexicalNode; [key: string]: unknown}
export type EmphasisMigrationCounts = {
  pairs: number
  unmatchedOpen: number
  unmatchedClose: number
  guillemetsRemoved: number
  textNodesChanged: number
}

type Cursor = {
  depth: number
  counts: EmphasisMigrationCounts
}

function isNode(value: unknown): value is LexicalNode {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function transformText(node: LexicalNode, cursor: Cursor): LexicalNode[] {
  const text = node.text ?? ''
  const originalFormat = Number(node.format ?? 0)
  const runs: {text: string; format: number}[] = []
  const append = (char: string) => {
    const format = cursor.depth > 0 ? originalFormat | BOLD_FORMAT : originalFormat
    const last = runs.at(-1)
    if (last && last.format === format) last.text += char
    else runs.push({text: char, format})
  }
  let changed = false
  for (const char of text) {
    if (char === legacyOpen) {
      cursor.depth += 1
      cursor.counts.guillemetsRemoved += 1
      changed = true
      continue
    }
    if (char === legacyClose) {
      if (cursor.depth === 0) {
        cursor.counts.unmatchedClose += 1
      } else {
        cursor.depth -= 1
        cursor.counts.pairs += 1
      }
      cursor.counts.guillemetsRemoved += 1
      changed = true
      continue
    }
    append(char)
  }
  if (!changed) return [node]
  cursor.counts.textNodesChanged += 1
  return runs.map(run => ({...node, text: run.text, format: run.format}))
}

function walkChildren(children: LexicalNode[], cursor: Cursor): LexicalNode[] {
  return children.flatMap(child => {
    if (!isNode(child)) return [child]
    if (child.type === 'text' && typeof child.text === 'string') return transformText(child, cursor)
    if (!Array.isArray(child.children)) return [child]
    return [{...child, children: walkChildren(child.children, cursor)}]
  })
}

/**
 * Idempotent pair removal across text nodes and nested inline containers.
 * Existing format bits are preserved (bold is OR-ed); unmatched marks are
 * removed and counted so no visible guillemets survive. Non-text nodes stay
 * structurally intact apart from transformed text descendants.
 */
export function migrateLexicalGuillemets(document: unknown): {body: unknown; counts: EmphasisMigrationCounts} {
  if (!isNode(document) || !isNode(document.root) || !Array.isArray(document.root.children)) {
    throw new Error('LEXICAL_DOCUMENT_INVALID')
  }
  const cursor: Cursor = {depth: 0, counts: {pairs: 0, unmatchedOpen: 0, unmatchedClose: 0, guillemetsRemoved: 0, textNodesChanged: 0}}
  const root = {...document.root, children: walkChildren(document.root.children, cursor)}
  cursor.counts.unmatchedOpen += cursor.depth
  return {body: {...(document as LexicalDocument), root}, counts: cursor.counts}
}

export function hasLexicalGuillemets(document: unknown): boolean {
  if (!isNode(document)) return false
  if (document.type === 'text' && typeof document.text === 'string') {
    return document.text.includes(legacyOpen) || document.text.includes(legacyClose)
  }
  return Array.isArray(document.children) && document.children.some(hasLexicalGuillemets)
}
