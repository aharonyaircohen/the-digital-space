// This deliberately supports only the source document's headings, paragraphs,
// lists and inline links. Text and URLs are rendered without editorial changes.
export function parseManual(markdown: string) {
  return markdown.trim().split(/\n\n+/).map(block => {
    if (block.startsWith('# ')) return { kind: 'title' as const, items: [block.slice(2)] }
    if (block.startsWith('## ')) return { kind: 'heading' as const, items: [block.slice(3)] }
    if (block.startsWith('- ')) return { kind: 'unordered' as const, items: block.split('\n').map(line => line.slice(2)) }
    if (/^\d+\. /.test(block)) return { kind: 'ordered' as const, items: block.split('\n').map(line => line.replace(/^\d+\. /, '')) }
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
