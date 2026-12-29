import {resolveCourseOffering,type OfferingCourse} from '../offering/domain.ts'
import type {Payload} from 'payload'
import {chronicDehydrationOpenEnabled, chronicDehydrationEntry} from '../courses/chronic-dehydration-policy.ts'
import {chronicDehydrationCopy as freeCopy} from './chronic-dehydration-draft-copy.ts'
import {approvedCatalogDescription} from './catalog-copy.ts'

type CatalogEntry = {
  title: string; body: string; href: string; image: string
  imageAlt?: string | null; imageCredit?: string | null
  formatLabel: string; status: string; statusLabel: string; linkLabel: string
  showPendingDate?: boolean
}

// Catalog reads are independent of enrollment and preview privileges. Project
// public metadata only. Display explicitly publishes catalog copy, never lessons.
export async function readCatalogEntries(payload: Pick<Payload, 'find'> & Partial<Pick<Payload, 'db'>>, surface: 'home' | 'courses' = 'courses') {
  const result = await payload.find({collection: 'courses', overrideAccess: true, depth: 0, pagination: false,
    where: {and: [{'catalog.display': {in: ['open', 'comingSoon']}}, {archivedAt: {exists: false}}]},
    select: {catalog: true,slug:true,commerce:true,landing:true,schedule:true,registrationPaused:true,interestFormOpen:true,archivedAt:true}, sort: 'id'})
  const policies = payload.db ? (await payload.db.pool.query(`SELECT p.course_id,p.mode,c.slug,c.schedule_payment_requires_dates
    FROM course_registration_policies p JOIN courses c ON c.id=p.course_id`)).rows : []
  return result.docs.flatMap<CatalogEntry>(course => {
    const policy=policies.find(p=>p.course_id===course.id)
    const resolvedCourse={...course,...(policy?{waitlistPolicy:{mode:policy.mode}}:{})}
    const c = course.catalog
    // Insert-only editorial cards may be separate Course rows. Only an exact
    // local course destination can inherit the target's free-registration note
    // policy; the card's authored labels/href and checkout authority stay intact.
    const destinationSlug = c?.href?.match(/^\/courses\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/waitlist)?$/)?.[1]
    const destinationPolicy = !policy && destinationSlug ? policies.find(p=>p.slug===destinationSlug) : undefined
    const freeRegistration = policy
      ? policy.mode === 'waitlist' && course.schedule?.paymentRequiresDates === true
      : destinationPolicy?.mode === 'waitlist' && destinationPolicy.schedule_payment_requires_dates === true
    if (course.slug === 'site-catalog-water' && chronicDehydrationOpenEnabled() && c?.image) return [{
      title: freeCopy['card.title'], body: freeCopy['card.description'], href: chronicDehydrationEntry,
      image: c.image, imageAlt: c.imageAlt, imageCredit: c.imageCredit,
      formatLabel: freeCopy['card.formatLabel'], status: 'open',
      statusLabel: freeCopy['card.statusLabel'], linkLabel: freeCopy['card.buttonLabel'],
    }]
    const offering=(policy || course.commerce?.reconciled)?resolveCourseOffering(resolvedCourse as OfferingCourse,new Date(),{forceClosed:process.env.OFFERING_CHECKOUT_CLOSED==='true'}):null
    return c?.title && c.description && c.href && c.image && c.formatLabel && c.statusLabel && c.buttonLabel
      && c.display && ['open', 'comingSoon'].includes(c.display) ? [{
      title: c.title, body: freeRegistration ? c.description : approvedCatalogDescription(c.href, surface) ?? c.description, href: offering?.cta||(policy?'/courses/'+encodeURIComponent(course.slug||''):c.href), image: c.image, imageAlt: c.imageAlt,
      imageCredit: c.imageCredit, formatLabel: c.formatLabel, status: offering?(offering.state==='open'?'open':'upcoming'):c.display === 'open' ? 'open' : 'upcoming',
      statusLabel: c.statusLabel, linkLabel: c.buttonLabel, showPendingDate: !freeRegistration,
    }] : []
  })
}
