// This deliberately supports only the source document's headings, paragraphs,
// lists and inline links. Text and URLs are rendered without editorial changes.
export function parseManual(markdown: string) {
  return markdown.trim().split(/\n\n+/).map(block => {
    if (block.startsWith('# ')) return { kind: 'title' as const, items: [block.slice(2)] }
    if (block.startsWith('## ')) return { kind: 'heading' as const, items: [block.slice(3)] }
    if (block.split('\n').every(line => line.startsWith('- '))) return { kind: 'unordered' as const, items: block.split('\n').map(line => line.slice(2)) }
    if (block.split('\n').every(line => /^\d+\. /.test(line))) return { kind: 'ordered' as const, items: block.split('\n').map(line => line.replace(/^\d+\. /, '')) }
    return { kind: 'paragraph' as const, items: [block] }
  })
}

export function inlineParts(text: string) {
  return text.split(/(\[[^\]]+\]\([^)]+\))/g).filter(Boolean).map(part => {
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part)
    return link ? { text: link[1], href: link[2] } : { text: part, href: undefined }
  })
}

// CMS-controlled articles retain the narrow source syntax; links must stay safe.
export function validManualArticle(value: unknown): true | string {
  if (value === undefined || value === null || value === '') return true
  if (typeof value !== 'string') return 'Use plain Markdown text.'
  for (const block of parseManual(value)) for (const item of block.items) for (const part of inlineParts(item)) {
    if (!part.href) continue
    try {
      const url = new URL(part.href)
      if (url.protocol !== 'https:' || url.username || url.password) return 'Article links must use HTTPS without credentials.'
    } catch { return 'Article links must use HTTPS without credentials.' }
  }
  return true
}

export type ManualBlock = ReturnType<typeof parseManual>[number]
export type SystemComponent = {
  id: string; source: string; name: string; href: string; description: string; specs: string[]; image?: string
}

// A deterministic content fingerprint scopes local state, never a security primitive.
export function contentIdentity(text: string): string {
  let value = 2166136261
  for (const char of text) value = Math.imul(value ^ char.charCodeAt(0), 16777619)
  return (value >>> 0).toString(36)
}

export function componentFromSource(source: string): SystemComponent | null {
  const match = /^\[([^\]]+)\]\(([^)]+)\)([\s\S]*)$/.exec(source)
  if (!match) return null
  const [, name, href, rest] = match
  // Split only at known complete source sentence boundaries. Every character,
  // including spaces and punctuation, belongs to exactly one retained span.
  const start = rest.search(/(?:להזמנה:|דגם:|נדרשים |אפשרות אחת\.)/)
  const description = start < 0 ? rest : rest.slice(0, start)
  const specs = start < 0 ? [] : rest.slice(start).split(/(?<=\.)(?= [א-ת])/)
  return {id: contentIdentity(source), source, name, href, description, specs}
}

export function systemViewModel(markdown: string) {
  const blocks = parseManual(markdown)
  const fallback = {kind: 'generic' as const, blocks}
  // Narrow, boundary-based recognition. Unknown, extra, duplicate or reordered
  // sections keep their original source order through the generic presentation.
  if (blocks.length !== 10 || blocks[0].kind !== 'title' || blocks[1].kind !== 'paragraph'
    || blocks[2].kind !== 'heading' || !blocks[2].items[0].startsWith('דרישה מוקדמת: ')
    || blocks[3].kind !== 'unordered' || blocks[4].kind !== 'heading' || blocks[4].items[0] !== 'הרכיבים'
    || blocks[5].kind !== 'ordered' || blocks[6].kind !== 'heading' || blocks[6].items[0] !== 'הרכבה'
    || blocks[7].kind !== 'ordered' || blocks[8].kind !== 'heading' || blocks[8].items[0] !== 'הערה על המוצרים ב-AliExpress'
    || blocks[9].kind !== 'paragraph') return fallback
  const components = blocks[5].items.map(componentFromSource)
  if (components.some(item => !item) || !components.length || !blocks[7].items.length) return fallback
  return {kind: 'structured' as const, blocks, title: blocks[0].items[0], intro: blocks[1].items[0],
    prerequisite: {heading: blocks[2].items[0], items: blocks[3].items},
    componentsHeading: blocks[4].items[0], components: components as SystemComponent[],
    assemblyHeading: blocks[6].items[0], steps: blocks[7].items,
    note: {heading: blocks[8].items[0], text: blocks[9].items[0]}, revision: contentIdentity(markdown)}
}

// Product photography has a separate provenance contract from decorative site
// photography. Accept explicit same-origin paths or credential-free HTTPS only.
export function safeComponentImage(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048 || /[\\\s\u0000-\u001f]/.test(value)) return undefined
  if (/^\/(?!\/)/.test(value)) return value
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) return value
  } catch { /* Invalid media uses the same decorative fallback. */ }
  return undefined
}
