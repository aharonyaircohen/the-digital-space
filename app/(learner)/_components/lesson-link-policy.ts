import {isExternalLink, publicLinkOrigin} from '../../../site/link-policy.ts'

export type LessonDestination = {href: string; external: boolean; hostname: string}

/** Validate at the lesson rendering boundary; navigation policy alone is not a sanitizer. */
export function resolveLessonLink(value: unknown, origin = publicLinkOrigin()): LessonDestination | null {
  if (typeof value !== 'string' || !value || value !== value.trim()
    || /[\u0000-\u0020\u007f-\u009f\\]/u.test(value) || /%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)/iu.test(value)
    || /%(?![0-9a-f]{2})/iu.test(value) || value.startsWith('//')) return null
  const absolute = /^https?:\/\//iu.test(value)
  // Reject scheme-like relative references and malformed absolute inputs before WHATWG normalization.
  if (absolute ? !/^https?:\/\/[^/\s?#]+/iu.test(value) || /^https?:\/\/[^/?#]*@/iu.test(value) : /^[^/?#]*:/u.test(value)) return null
  try {
    const url = new URL(value, origin)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null
    const external = isExternalLink(url.href, origin)
    if (external && url.protocol !== 'https:') return null
    return {href: value, external, hostname: url.hostname}
  } catch { return null }
}

export const isRawLinkLabel = (label: string): boolean => /^(?:https?:\/\/|www\.|\/\/)\S+$/iu.test(label.trim())

export function resourceTitle(label: string, destination: LessonDestination): string {
  const trimmed = label.trim()
  if (trimmed && !isRawLinkLabel(trimmed)) return trimmed
  const host = destination.hostname.toLowerCase().replace(/\.$/u, '')
  if (host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com')) return 'YouTube'
  if (host === 'facebook.com' || host.endsWith('.facebook.com')) return 'Facebook'
  return destination.hostname
}
