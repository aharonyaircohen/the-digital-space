import type {Payload} from 'payload'
import {courseContent, systemViewer, visibilityWhere} from '../content/visibility.ts'

// Catalog reads are independent of enrollment and preview privileges. Project
// public metadata only; even an authenticated admin sees no draft courses here.
export async function readCatalogEntries(payload: Pick<Payload, 'find'>) {
  const result = await payload.find({collection: 'courses', overrideAccess: true, depth: 0, pagination: false,
    where: {and: [{'catalog.listed': {equals: true}}, visibilityWhere(courseContent, new Date(), systemViewer)]},
    select: {catalog: true}, sort: 'id'})
  return result.docs.flatMap(course => {
    const c = course.catalog
    return c?.title && c.description && c.href && c.image && c.formatLabel && c.statusLabel && c.buttonLabel
      && c.status && ['open', 'upcoming', 'closed'].includes(c.status) ? [{
      title: c.title, body: c.description, href: c.href, image: c.image, imageAlt: c.imageAlt,
      imageCredit: c.imageCredit, formatLabel: c.formatLabel, status: c.status,
      statusLabel: c.statusLabel, linkLabel: c.buttonLabel,
    }] : []
  })
}
