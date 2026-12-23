import type {Payload} from 'payload'
import {approvedCatalogDescription} from './catalog-copy.ts'

// Catalog reads are independent of enrollment and preview privileges. Project
// public metadata only. Display explicitly publishes catalog copy, never lessons.
export async function readCatalogEntries(payload: Pick<Payload, 'find'>, surface: 'home' | 'courses' = 'courses') {
  const result = await payload.find({collection: 'courses', overrideAccess: true, depth: 0, pagination: false,
    where: {and: [{'catalog.display': {in: ['open', 'comingSoon']}}, {archivedAt: {exists: false}}]},
    select: {catalog: true}, sort: 'id'})
  return result.docs.flatMap(course => {
    const c = course.catalog
    return c?.title && c.description && c.href && c.image && c.formatLabel && c.statusLabel && c.buttonLabel
      && c.display && ['open', 'comingSoon'].includes(c.display) ? [{
      title: c.title, body: approvedCatalogDescription(c.href, surface) ?? c.description, href: c.href, image: c.image, imageAlt: c.imageAlt,
      imageCredit: c.imageCredit, formatLabel: c.formatLabel, status: c.display === 'open' ? 'open' : 'upcoming',
      statusLabel: c.statusLabel, linkLabel: c.buttonLabel,
    }] : []
  })
}
