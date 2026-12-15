import source from './manual-ro-vortex.json' with { type: 'json' }

// This deliberately supports only the source document's headings, paragraphs,
// lists and inline links. Text and URLs are rendered without editorial changes.
export const manualBlocks = source.markdown.trim().split(/\n\n+/).map(block => {
  if (block.startsWith('# ')) return { kind: 'title' as const, items: [block.slice(2)] }
  if (block.startsWith('## ')) return { kind: 'heading' as const, items: [block.slice(3)] }
  if (block.startsWith('- ')) return { kind: 'unordered' as const, items: block.split('\n').map(line => line.slice(2)) }
  if (/^\d+\. /.test(block)) return { kind: 'ordered' as const, items: block.split('\n').map(line => line.replace(/^\d+\. /, '')) }
  return { kind: 'paragraph' as const, items: [block] }
})
export const manualTitle = manualBlocks[0].items[0]

export function inlineParts(text: string) {
  return text.split(/(\[[^\]]+\]\([^)]+\))/g).filter(Boolean).map(part => {
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part)
    return link ? { text: link[1], href: link[2] } : { text: part, href: undefined }
  })
}
