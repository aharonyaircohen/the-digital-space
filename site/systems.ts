import type {Payload, RequiredDataFromCollectionSlug} from 'payload'

type PageData = RequiredDataFromCollectionSlug<'site-pages'>

// Reuse approved domain copy and existing image metadata; no new UI copy.
export function buildSystemsPage(home: PageData, catalog: PageData, manualTitle: string): PageData {
  const domain = home.sections.find(s => s.anchor === 'explore')!.entries!.find(e => e.icon === 'system')!
  const water = home.sections.find(s => s.anchor === 'explore')!.entries!.find(e => e.icon === 'water')!
  return {
    title: domain.title, path: '/systems', _status: 'published',
    seo: {title: domain.title, description: domain.body, image: water.image},
    sections: [
      {type: 'hero', anchor: 'systems', title: domain.title, body: domain.body,
        image: water.image, imageAlt: water.imageAlt, imageCredit: water.imageCredit,
        primaryLabel: domain.linkLabel, primaryHref: '#guides',
        secondaryLabel: water.title, secondaryHref: '/water'},
      {type: 'cards', anchor: 'guides', title: 'מערכות ומדריכים', entries: [
        {title: manualTitle, body: domain.body, href: domain.href, linkLabel: domain.linkLabel,
          image: water.image, imageAlt: water.imageAlt, imageCredit: water.imageCredit, icon: 'system'},
      ]},
      {type: 'richText', anchor: 'explore', title: home.sections.find(s => s.anchor === 'explore')!.title,
        primaryLabel: water.title, primaryHref: '/water', secondaryLabel: catalog.title, secondaryHref: '/courses'},
    ],
  }
}

export async function seedSystemsPage(payload: Payload, home: PageData, catalog: PageData, manualTitle: string) {
  const data = buildSystemsPage(home, catalog, manualTitle)
  const existing = await payload.find({collection: 'site-pages', overrideAccess: true, limit: 1,
    where: {path: {equals: data.path}}})
  if (!existing.totalDocs) await payload.create({collection: 'site-pages', overrideAccess: true, data})
}
