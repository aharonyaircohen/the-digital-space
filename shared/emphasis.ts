// One shared emphasis contract for visitor-facing plain strings, emails and the
// read-time projection of legacy CMS content. Legacy guillemets are recognized
// only by code point so pre-migration data renders without visible marks; they
// are never emitted by authored copy.
export const legacyOpen = String.fromCharCode(0xAB)
export const legacyClose = String.fromCharCode(0xBB)
export const emphasisMark = '**'

export type EmphasisSegment = {text: string; emphasis: boolean}

function toCanonicalMarkers(input: string): string {
  return input.replaceAll(legacyOpen, emphasisMark).replaceAll(legacyClose, emphasisMark)
}

/** Display-only projection for plain CMS strings. Never use when persisting copy. */
export function normalizeDisplayString(value: string): string {
  return toCanonicalMarkers(value).replace(/[\u2013\u2014]/gu, '-')
}

/** Paired inline emphasis spans; stray markers are dropped without losing words. */
export function parseEmphasis(input?: string | null): EmphasisSegment[] {
  if (!input) return []
  const text = toCanonicalMarkers(input)
  const segments: EmphasisSegment[] = []
  const paired = /\*\*([\s\S]+?)\*\*/gu
  let cursor = 0
  for (const match of text.matchAll(paired)) {
    const start = match.index ?? 0
    if (start > cursor) segments.push({text: text.slice(cursor, start), emphasis: false})
    segments.push({text: match[1], emphasis: true})
    cursor = start + match[0].length
  }
  if (cursor < text.length) segments.push({text: text.slice(cursor), emphasis: false})
  return segments
    .map(segment => ({...segment, text: segment.text.replaceAll(emphasisMark, '')}))
    .filter(segment => segment.text.length > 0)
}

/** Plain text for attributes, subjects, plain-text email parts and aria labels. */
export function plainEmphasisText(input?: string | null): string {
  return parseEmphasis(input).map(segment => segment.text).join('')
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch]!))
}

/** Emphasized HTML for standalone string pages; text is escaped before wrapping. */
export function emphasisHtml(input: string, spanStyle = 'font-weight:600', spanClass?: string): string {
  return parseEmphasis(input).map(segment => {
    const escaped = escapeHtml(segment.text)
    if (!segment.emphasis) return escaped
    return spanClass ? `<span class="${spanClass}">${escaped}</span>` : `<span style="${spanStyle}">${escaped}</span>`
  }).join('')
}
