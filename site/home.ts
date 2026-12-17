import {learningArea} from './learning-area.ts'
import type {SitePage} from '../payload-types.ts'
import type {Payload, RequiredDataFromCollectionSlug} from 'payload'

// A fresh CMS identity lets the insert-only seed preserve the original homepage
// and all editor drafts. /home is an alias; its public canonical remains /.
export const homeContentPath = '/home'
export const courseOverviewPath = '/courses/masa-banishima/overview'
export const courseSectionAnchors = ['method', 'how', 'results', 'questions']
// Payload array IDs belong to one parent document; copies need fresh IDs.
export function freshSection<T>(value: T): T {
  if (Array.isArray(value)) return value.map(freshSection) as T
  if (value && typeof value === 'object') return Object.fromEntries(
    Object.entries(value).filter(([key]) => key !== 'id').map(([key, item]) => [key, freshSection(item)]),
  ) as T
  return value
}
type PageData = RequiredDataFromCollectionSlug<'site-pages'>

export function buildSiteHome(original: PageData, catalog: PageData): PageData {
  const hero = original.sections.find(s => s.type === 'hero')!
  const domains = original.sections.find(s => s.anchor === 'explore')!
  const about = original.sections.find(s => s.anchor === 'about')!
  return {
    title: original.title, path: homeContentPath, _status: 'published',
    seo: {...original.seo, description: hero.body},
    sections: [
      {...hero, title: original.title, primaryLabel: catalog.title, primaryHref: '/courses',
        secondaryLabel: domains.title, secondaryHref: '#explore'},
      {...domains, entries: domains.entries?.map(e => e.icon === 'system' ? {...e, href: '/systems'} : e)},
      {...catalog.sections[0], anchor: 'catalog', note: 'source:courses', primaryLabel: domains.primaryLabel, primaryHref: '/courses'},
      {type: 'cards', anchor: 'latest-articles', title: 'מאמרים', note: 'source:articles', primaryLabel: 'מאמרים', primaryHref: '/articles'},
      {...about, body: about.body?.split('\n')[0], imageAlt: null, image: null},
    ],
  }
}

export async function seedSiteHome(payload: Payload, original: PageData, catalog: PageData) {
  const existing = await payload.find({collection: 'site-pages', overrideAccess: false, draft: false, limit: 1,
    where: {path: {equals: '/'}}})
  const published = existing.docs[0]?.sections ? existing.docs[0] : null // Public access + draft:false excludes pending drafts.
  // Preserve the actual published copy, including editor changes, when moving it.
  const source = published || original
  const overview: PageData = {
    title: catalog.title, path: courseOverviewPath, _status: 'published',
    sections: freshSection(source.sections.filter(s => courseSectionAnchors.includes(s.anchor || ''))),
  }
  for (const data of [buildSiteHome(original, catalog), overview]) {
    const found = await payload.find({collection: 'site-pages', overrideAccess: true, limit: 1, where: {path: {equals: data.path}}})
    if (!found.totalDocs && data.sections.length) await payload.create({collection: 'site-pages', overrideAccess: true, data})
  }
}

/** Change only the home hero; the published catalogue action remains available. */
export function homeHeroForViewer(section: SitePage['sections'][number], signedIn: boolean) {
  if (!signedIn || section.type !== 'hero') return section
  return {...section, primaryHref: learningArea.href, primaryLabel: learningArea.label,
    secondaryHref: section.primaryHref, secondaryLabel: section.primaryLabel}
}
