import {resolveCourseOffering,type OfferingCourse} from '../offering/domain.ts'
import type {Payload} from 'payload'

// Catalog reads are independent of enrollment and preview privileges. Project
// public metadata only. Display explicitly publishes catalog copy, never lessons.
export async function readCatalogEntries(payload: Pick<Payload, 'find'>) {
  const result = await payload.find({collection: 'courses', overrideAccess: true, depth: 0, pagination: false,
    where: {and: [{'catalog.display': {in: ['open', 'comingSoon']}}, {archivedAt: {exists: false}}]},
    select: {catalog: true,slug:true,commerce:true,landing:true,schedule:true,registrationPaused:true,interestFormOpen:true,archivedAt:true}, sort: 'id'})
  return result.docs.flatMap(course => {
    const c = course.catalog
    const offering=course.commerce?.reconciled?resolveCourseOffering(course as OfferingCourse,new Date(),{forceClosed:process.env.OFFERING_CHECKOUT_CLOSED==='true'}):null
    return c?.title && c.description && c.href && c.image && c.formatLabel && c.statusLabel && c.buttonLabel
      && c.display && ['open', 'comingSoon'].includes(c.display) ? [{
      title: c.title, body: c.description, href: offering?.cta||c.href, image: c.image, imageAlt: c.imageAlt,
      imageCredit: c.imageCredit, formatLabel: c.formatLabel, status: offering?(offering.state==='open'?'open':'upcoming'):c.display === 'open' ? 'open' : 'upcoming',
      statusLabel: c.statusLabel, linkLabel: c.buttonLabel,
    }] : []
  })
}
