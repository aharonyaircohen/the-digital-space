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
export type ComponentSources = {
  backup?: {url: string; label?: string; note?: string}
  isUnique?: boolean
  uniqueNote?: string
}
export type SystemComponentSources = Record<string, ComponentSources>

export type SystemComponent = ComponentSources & {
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

export function systemViewModel(markdown: string, sources: SystemComponentSources = {}) {
  const blocks = parseManual(markdown)
  const fallback = {kind: 'generic' as const, blocks}
  // Recognize only the legacy sequence or the complete canonical hydrogen guide.
  // Unknown, duplicate, missing and reordered sections retain generic rendering.
  if (blocks[0]?.kind !== 'title' || blocks[1]?.kind !== 'paragraph') return fallback
  const sections: {heading: string; blocks: ManualBlock[]}[] = []
  for (const block of blocks.slice(2)) {
    if (block.kind === 'heading') sections.push({heading: block.items[0], blocks: []})
    else if (sections.length && block.kind !== 'title') sections.at(-1)!.blocks.push(block)
    else return fallback
  }
  const legacy = ['דרישה מוקדמת: מערכת אוסמוזה ביתית', 'הרכיבים', 'הרכבה', 'הערה על המוצרים ב-AliExpress']
  const hydrogen = ['עיקרון המימן', ...legacy.slice(0, 2), 'הוורטקס', 'המערך כפי שנראה בסרטונים (15.12.2026)',
    'סרטונים', 'הרכבה', 'חיבור המימן', 'מדידות', 'בטיחות', 'מה חסר בתיעוד', legacy[3]]
  const headings = sections.map(section => section.heading)
  const matches = (expected: string[]) => expected.length === headings.length && expected.every((heading, i) => heading === headings[i])
  const publicHydrogen = hydrogen.filter(heading => heading !== 'מה חסר בתיעוד')
  if (!matches(legacy) && !matches(hydrogen) && !matches(publicHydrogen)) return fallback
  const section = (heading: string) => sections.find(section => section.heading === heading)!
  const prerequisite = section(legacy[0])
  const parts = section('הרכיבים')
  const assembly = section('הרכבה')
  const note = section(legacy[3])
  if (prerequisite.blocks.length !== 1 || prerequisite.blocks[0].kind !== 'unordered'
    || parts.blocks.length !== 1 || parts.blocks[0].kind !== 'ordered'
    || assembly.blocks.length !== 1 || assembly.blocks[0].kind !== 'ordered'
    || note.blocks.length !== 1 || note.blocks[0].kind !== 'paragraph'
    || sections.some(section => !section.blocks.length)) return fallback
  const components = parts.blocks[0].items.map(source => {
    const component = componentFromSource(source)
    if (!component) return null
    return {...component, ...safeComponentSources(sources[component.href])}
  })
  if (components.some(item => !item) || !components.length || !assembly.blocks[0].items.length) return fallback
  return {kind: 'structured' as const, blocks, sections, title: blocks[0].items[0], intro: blocks[1].items[0],
    prerequisite: {heading: prerequisite.heading, items: prerequisite.blocks[0].items},
    componentsHeading: parts.heading, components: components as SystemComponent[],
    assemblyHeading: assembly.heading, steps: assembly.blocks[0].items,
    note: {heading: note.heading, text: note.blocks[0].items[0]}, revision: contentIdentity(markdown)}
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

// Optional editorial metadata never changes the lossless Markdown spans. A missing
// backup means unknown availability; uniqueness must be explicitly supplied.
export function safeComponentSources(value: ComponentSources | undefined): ComponentSources {
  if (!value) return {}
  if (value.backup) {
    try {
      const url = new URL(value.backup.url)
      if (url.protocol === 'https:' && !url.username && !url.password) {
        return {backup: {...value.backup}}
      }
    } catch { /* Invalid optional links are omitted, never rendered. */ }
    return {}
  }
  return value.isUnique === true ? {isUnique: true, uniqueNote: value.uniqueNote} : {}
}
