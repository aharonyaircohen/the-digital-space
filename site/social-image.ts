// Only established public media owners are eligible for crawler metadata.
// This module is shared with CMS validation; it never probes editor supplied URLs.
const externalHosts = new Set(['images.unsplash.com', 'images.pexels.com'])
const localImage = /^(?:\/images\/[a-zA-Z0-9/_-]+\.(?:jpg|jpeg|png|webp|gif)|\/courses\/masa-banishima\/social-card\.jpg|\/(?:admin\/)?api\/site-article-media\/file\/[a-zA-Z0-9_.-]+\.(?:jpg|jpeg|png|webp|gif))$/
export function safePublicImage(value: string, origin?: string): boolean {
  if (!value || /[\\\u0000-\u0020\u007f]/.test(value) || /%|(?:^|\/)\.{1,2}(?:\/|$)/.test(value.split('?')[0])) return false
  if (value.startsWith('/')) return !value.startsWith('//') && localImage.test(value)
  try {
    const url = new URL(value)
    if (url.username || url.password || url.hash) return false
    if (origin && url.origin === origin) return localImage.test(url.pathname) && !url.search
    return url.protocol === 'https:' && !url.port && externalHosts.has(url.hostname)
      && ![...url.searchParams.keys()].some(key => /token|sign|credential|expires|auth|key/i.test(key))
  } catch { return false }
}
