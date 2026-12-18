import type {Payload} from 'payload'

/** Resolve only locally owned destinations. External/static destinations keep their
 * existing behavior; editorial and course routes cannot survive archive in menus. */
export async function publicPathIsVisible(payload: Pick<Payload, 'find'>, href: string): Promise<boolean> {
  if (!href.startsWith('/') || href.startsWith('//')) return true
  const path = href.split(/[?#]/)[0]
  const courseSlug = /^\/courses\/([^/]+)/.exec(path)?.[1]
  if (courseSlug) {
    const result = await payload.find({collection: 'courses', overrideAccess: true, depth: 0, limit: 1,
      where: {and: [{slug: {equals: courseSlug}}, {archivedAt: {exists: true}}]}, select: {slug: true}})
    if (result.totalDocs) return false
  }
  const mappings = [
    ['site-pages', 'path', path === '/' ? '/home' : path],
    ...(path.startsWith('/systems/') ? [['site-systems', 'slug', path.slice('/systems/'.length)]] : []),
    ...(path.startsWith('/articles/') ? [['site-articles', 'sourceId', Number(path.slice('/articles/'.length))]] : []),
    ...(courseSlug ? [['site-journeys', 'slug', courseSlug]] : []),
  ] as const
  for (const [collection, field, value] of mappings) {
    const result = await payload.find({collection: collection as 'site-pages', overrideAccess: true, depth: 0, limit: 1,
      where: {[field]: {equals: value}}, select: {_status: true, archivedAt: true}})
    const doc = result.docs[0]
    if (doc && (doc.archivedAt || doc._status !== 'published')) return false
  }
  return true
}
