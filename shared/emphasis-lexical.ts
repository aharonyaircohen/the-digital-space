import {legacyClose, legacyOpen} from './emphasis.ts'

export const BOLD_FORMAT = 1
export type LexicalNode = {type?: string; text?: string; format?: number; children?: LexicalNode[]; [key: string]: unknown}
export type LexicalDocument = {root?: LexicalNode; [key: string]: unknown}
export type EmphasisMigrationCounts = {pairs: number; unmatchedOpen: number; unmatchedClose: number; guillemetsRemoved: number; textNodesChanged: number}
function isNode(value: unknown): value is LexicalNode {return !!value && typeof value === 'object' && !Array.isArray(value)}

/** Preserve words, inline containers, metadata and every existing format bit. */
export function migrateLexicalGuillemets(document: unknown): {body: unknown; counts: EmphasisMigrationCounts} {
  if (!isNode(document) || !isNode(document.root) || !Array.isArray(document.root.children)) throw Error('LEXICAL_DOCUMENT_INVALID')
  const counts: EmphasisMigrationCounts = {pairs: 0, unmatchedOpen: 0, unmatchedClose: 0, guillemetsRemoved: 0, textNodesChanged: 0}
  let depth = 0
  function walk(node: LexicalNode): LexicalNode[] {
    if (!isNode(node)) throw Error('LEXICAL_NODE_INVALID')
    if (node.type !== 'text' || typeof node.text !== 'string') {
      return [Array.isArray(node.children) ? {...node, children: node.children.flatMap(walk)} : node]
    }
    if (node.format !== undefined && (!Number.isInteger(node.format) || node.format < 0 || node.format > 0x7fffffff)) throw Error('LEXICAL_TEXT_FORMAT_INVALID')
    const format = node.format ?? 0
    const runs: {text: string; format: number}[] = []
    let changed = false
    for (const char of node.text) {
      if (char === legacyOpen) {depth++; counts.guillemetsRemoved++; changed = true; continue}
      if (char === legacyClose) {
        if (depth) {depth--; counts.pairs++} else counts.unmatchedClose++
        counts.guillemetsRemoved++; changed = true; continue
      }
      const nextFormat = depth ? format | BOLD_FORMAT : format
      if (nextFormat !== format) changed = true
      const last = runs.at(-1)
      if (last?.format === nextFormat) last.text += char
      else runs.push({text: char, format: nextFormat})
    }
    if (!changed) return [node]
    counts.textNodesChanged++
    // Retain an empty text node when it held only punctuation; no structural nodes are removed.
    return runs.length ? runs.map(run => ({...node, ...run})) : [{...node, text: ''}]
  }
  const root = {...document.root, children: document.root.children.flatMap(walk)}
  counts.unmatchedOpen = depth
  return {body: {...document, root}, counts}
}

export function hasLexicalGuillemets(value: unknown): boolean {
  if (!isNode(value)) return false
  if (value.type === 'text' && typeof value.text === 'string' && (value.text.includes(legacyOpen) || value.text.includes(legacyClose))) return true
  return (isNode(value.root) && hasLexicalGuillemets(value.root)) || (Array.isArray(value.children) && value.children.some(hasLexicalGuillemets))
}
