/** Public navigation policy only; URL/content sanitization remains with each renderer. */
export const canonicalLinkOrigin = 'https://gameofcreation.tech'
// Next injects this public, validated origin at the build boundary, equally for SSR/client.
export function publicLinkOrigin(): string {
  // Next replaces this literal env access. Standalone browser renderers have no
  // process global and use the canonical origin without requiring a Node shim.
  try { return process.env.NEXT_PUBLIC_LINK_ORIGIN || canonicalLinkOrigin }
  catch { return canonicalLinkOrigin }
}
export function isExternalLink(href: unknown, origin = publicLinkOrigin()): boolean {
  if (typeof href !== 'string' || !href.trim()) return false
  try {
    const url = new URL(href, origin)
    if (!['http:', 'https:'].includes(url.protocol)) return false
    const canonical = url.hostname === 'gameofcreation.tech' && !url.port
    return !canonical && url.origin !== new URL(origin).origin
  } catch { return false }
}
export function publicLinkProps(href: unknown, rel?: string, origin = publicLinkOrigin()): {target: '_blank' | undefined; rel: string | undefined} {
  const tokens = [...new Set((rel || '').split(/\s+/).filter(token => token && token.toLowerCase() !== 'opener')
    .map(token => ['noopener', 'noreferrer'].includes(token.toLowerCase()) ? token.toLowerCase() : token))]
  if (isExternalLink(href, origin)) {
    for (const token of ['noopener', 'noreferrer']) if (!tokens.some(value => value.toLowerCase() === token)) tokens.push(token)
    return {target: '_blank', rel: tokens.join(' ')}
  }
  return {target: undefined, rel: tokens.join(' ') || undefined}
}
