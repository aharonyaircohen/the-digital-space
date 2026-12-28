export const chronicDehydrationSlug = 'chronic-dehydration-1'
export const chronicDehydrationEntry = '/courses/chronic-dehydration-1/enroll'

/** Explicit release environments only; production requires both public origins. */
export function chronicDehydrationOpenEnabled(env: Readonly<Record<string, string | undefined>> = process.env) {
  if (!['staging', 'production'].includes(env.APP_ENV ?? '')) return false
  if (env.APP_ENV === 'production' && (!env.SERVER_URL || !env.NEXT_PUBLIC_SERVER_URL)) return false
  const origins = [env.SERVER_URL, env.NEXT_PUBLIC_SERVER_URL].filter(Boolean) as string[]
  if (!origins.length) return false
  try {
    return origins.every(raw => {
      const url = new URL(raw)
      const host = url.hostname.replace(/\.$/, '')
      const isLocalHost = host === 'localhost' || host.endsWith('.localhost') || host.startsWith('127.')
        || host === '0.0.0.0' || host === '::1' || host === '[::1]'
      return !isLocalHost && url.protocol === 'https:' && !url.username && !url.password && url.href === url.origin + '/'
        && (env.APP_ENV === 'production' || (host !== 'gameofcreation.tech' && !host.endsWith('.gameofcreation.tech') && host !== 'tdspace.onrender.com'))
    }) && new Set(origins.map(raw => new URL(raw).origin)).size === 1
  } catch { return false }
}
