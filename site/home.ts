import {manualDemoPhoto} from '../content/manual-system-media.ts'
import {homeDigitalSpaceCopy as digitalSpace} from './home-digital-space-copy.ts'
import {homeCopy} from './home-about-copy.ts'
import {approvedCatalogDescription} from './catalog-copy.ts'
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
  return approvedHomePage({
    title: original.title, path: homeContentPath, _status: 'published',
    seo: {...original.seo, description: hero.body},
    sections: [
      {...hero, title: original.title, primaryLabel: catalog.title, primaryHref: '/courses',
        secondaryLabel: domains.title, secondaryHref: '#explore'},
      {...domains, entries: domains.entries?.map(e => e.icon === 'system' ? {...e, href: '/systems'} : e)},
      {...catalog.sections[0], anchor: 'catalog', note: 'source:courses', primaryLabel: domains.primaryLabel, primaryHref: '/courses'},
      {type: 'cards', anchor: 'latest-articles', title: 'מאמרים', note: 'source:articles', primaryLabel: 'מאמרים', primaryHref: '/articles'},
    ],
  })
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

/** Signed-in learners keep their learning action and the approved About destination. */
export function homeHeroForViewer(section: SitePage['sections'][number], signedIn: boolean) {
  if (!signedIn || section.type !== 'hero') return section
  return {...section, primaryHref: learningArea.href, primaryLabel: learningArea.label}
}

export const canonicalHomeAnchors: ReadonlySet<string> = new Set(['space-key', 'space-guidance', 'space-play'])

/** Public projection also updates previously seeded CMS documents without changing drafts. */
export function approvedHomePage<T extends Pick<PageData, 'sections' | 'seo'>>(page: T): T {
  const sections = page.sections.filter(section => section.anchor !== 'about' && !canonicalHomeAnchors.has(section.anchor || '')).map(section => {
    if (section.type === 'hero') return {...section, ...homeCopy.hero, note: null,
      primaryHref: '/courses', secondaryHref: '/about'}
    if (section.anchor === 'explore') return {...section, eyebrow: null, primaryLabel: null, primaryHref: null, secondaryLabel: null, secondaryHref: null, title: homeCopy.explore.title, body: homeCopy.explore.body,
      entries: section.entries?.map(entry => {
        const copy = homeCopy.explore.entries.find(copy => copy.icon === entry.icon)
        return copy ? {...entry, title: copy.title, body: copy.body, linkLabel: copy.linkLabel,
          ...(entry.icon === 'system' ? {image: manualDemoPhoto.src, imageAlt: manualDemoPhoto.alt, imageCredit: null} : {})} : entry
      })}
    if (section.anchor === 'catalog') return {...section, eyebrow: null, title: homeCopy.catalog.title, body: homeCopy.catalog.body}
    return section
  })
  const key: PageData['sections'][number] = {id: 'home-space-key', type: 'richText', anchor: 'space-key', title: digitalSpace.H1, body: digitalSpace.P1,
    entries: [{title: '', body: digitalSpace.S1}, {title: '', body: digitalSpace.S2}]}
  const guidance: PageData['sections'][number] = {id: 'home-space-guidance', type: 'richText', anchor: 'space-guidance', title: digitalSpace.H3, body: digitalSpace.P2,
    entries: [{title: '', body: digitalSpace.S3}, {title: '', body: digitalSpace.S5}]}
  const play: PageData['sections'][number] = {id: 'home-space-play', type: 'richText', anchor: 'space-play', title: digitalSpace.H4, body: digitalSpace.P3,
    note: digitalSpace.S6, entries: [{title: digitalSpace.H5, body: digitalSpace.S7}]}
  const hero = sections.findIndex(section => section.type === 'hero')
  sections.splice(hero < 0 ? 0 : hero + 1, 0, key)
  const articles = sections.findIndex(section => section.anchor === 'latest-articles')
  // In incomplete CMS records, keep editorial closing after the available operational content.
  sections.splice(articles < 0 ? sections.length : articles + 1, 0, guidance, play)
  return {...page, seo: {...page.seo, description: homeCopy.hero.body}, sections}
}

/** Keep offering visibility, pricing/status, destinations and images owned by the catalog. */
export function homeCatalogEntries<T extends {href: string; body: string}>(entries: T[]): T[] {
  return entries.map(entry => {
    const body = approvedCatalogDescription(entry.href, 'home')
    return body ? {...entry, body} : entry
  })
}
