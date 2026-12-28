export const chronicDehydrationSlug = 'chronic-dehydration-1'
export const chronicDehydrationEntry = '/courses/chronic-dehydration-1/enroll'

/** Draft feature is restricted to explicit Staging and a non-production public origin. */
export function chronicDehydrationOpenEnabled(env: Readonly<Record<string, string | undefined>> = process.env) {
  if (env.APP_ENV !== 'staging') return false
  const origins = [env.SERVER_URL, env.NEXT_PUBLIC_SERVER_URL].filter(Boolean) as string[]
  if (!origins.length) return false
  try {
    return origins.every(raw => {
      const url = new URL(raw)
      const host = url.hostname.replace(/\.$/, '')
      return url.protocol === 'https:' && !url.username && !url.password && url.href === url.origin + '/'
        && host !== 'gameofcreation.tech' && !host.endsWith('.gameofcreation.tech') && host !== 'tdspace.onrender.com'
    }) && new Set(origins.map(raw => new URL(raw).origin)).size === 1
  } catch { return false }
}
