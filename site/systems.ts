import {manualDemoPhoto} from '../content/manual-system-media.ts'
import type {Payload, RequiredDataFromCollectionSlug} from 'payload'
import type {SitePage} from '../payload-types'
import {approvedSitePage} from './page-copy.ts'

type PageData = RequiredDataFromCollectionSlug<'site-pages'>

// Reuse approved domain copy and existing image metadata; no new UI copy.
export function buildSystemsPage(home: PageData, catalog: PageData, manualTitle: string): PageData {
  const domain = home.sections.find(s => s.anchor === 'explore')!.entries!.find(e => e.icon === 'system')!
  const water = home.sections.find(s => s.anchor === 'explore')!.entries!.find(e => e.icon === 'water')!
  return approvedSitePage('/systems', {
    title: domain.title, path: '/systems', _status: 'published',
    seo: {title: domain.title, description: domain.body, image: water.image},
    sections: [
      {type: 'hero', anchor: 'systems', title: domain.title, body: domain.body,
        image: water.image, imageAlt: water.imageAlt, imageCredit: water.imageCredit,
        primaryLabel: domain.linkLabel, primaryHref: domain.href,
        secondaryLabel: water.title, secondaryHref: '/water'},
      {type: 'cards', anchor: 'guides', title: 'מערכות ומדריכים', entries: [
        {title: manualTitle, body: domain.body, href: domain.href, linkLabel: domain.linkLabel,
          image: manualDemoPhoto.src, imageAlt: manualDemoPhoto.alt, imageCredit: null, icon: 'system'},
      ]},
      {type: 'richText', anchor: 'explore', title: home.sections.find(s => s.anchor === 'explore')!.title,
        primaryLabel: water.title, primaryHref: '/water', secondaryLabel: catalog.title, secondaryHref: '/courses'},
    ],
  })
}

export async function seedSystemsPage(payload: Payload, home: PageData, catalog: PageData, manualTitle: string) {
  const data = buildSystemsPage(home, catalog, manualTitle)
  const existing = await payload.find({collection: 'site-pages', overrideAccess: true, limit: 1,
    where: {path: {equals: data.path}}})
  if (!existing.totalDocs) await payload.create({collection: 'site-pages', overrideAccess: true, data})
}

// Correct the legacy seeded action on read so existing CMS pages need no rewrite.
export function systemsHeroAction(section: SitePage['sections'][number]) {
  return section.type === 'hero' && section.primaryHref === '#guides'
    ? {...section, primaryHref: '/systems/manual-ro-vortex'} : section
}
