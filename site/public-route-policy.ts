import {waitlistCourseAllowed} from '../waitlist/course-profile.ts'
import type {Payload} from 'payload'
import {offeringFromRow} from '../offering/store.ts'
import {resolveCourseOffering} from '../offering/domain.ts'
import {contentIsVisible, siteSystemContent, systemViewer} from '../content/visibility.ts'

export type RouteKind = 'public' | 'protected' | 'redirect' | 'disabled' | 'admin' | 'non-html' | 'tokenized'
export type RoutePolicy = Readonly<{template: string; kind: RouteKind; reason: string; destination?: string; noindex?: boolean}>
const policy = (template: string, kind: RouteKind, reason: string, extra: Partial<RoutePolicy> = {}): RoutePolicy => ({template, kind, reason, ...extra})
const publicPage = (path: string) => policy(path, 'public', 'Anonymous HTML; leaf content adapter required')
const stage = (path: string) => policy(path, 'public', 'Anonymous generic stage HTML; state-specific redirects/404 tested', {noindex: true})
const protectedPage = (path: string) => policy(path, 'protected', 'learnerSession requires authenticated learner; anonymous redirects to login')

/** Each entry corresponds to an actual page/handler, never an excluded prefix.
 * Public noindex is deliberately distinct from access control. */
export const publicRoutePolicies: readonly RoutePolicy[] = [
  ...['/', '/about', '/water', '/systems', '/articles', '/[...sitePath]', '/systems/[slug]', '/articles/[id]', '/courses/[slug]', '/courses/masa-banishima'].map(publicPage),
  ...['/login', '/login/test', '/purchase/thanks', '/emails/unsubscribe',
    '/courses/[slug]/consent', '/courses/[slug]/interest', '/courses/[slug]/screening', '/courses/[slug]/screening/stop', '/courses/[slug]/welcome',
    '/courses/masa-banishima/consent', '/courses/masa-banishima/screening', '/courses/masa-banishima/screening/stop', '/courses/masa-banishima/welcome'].map(stage),
  policy('/courses/chronic-dehydration/enroll', 'disabled', 'Staging/production free entry requires a consistent HTTPS public origin; dedicated tasks76 QA verifies runtime gate and noindex.', {noindex:true}),
  ...['/courses/masa-banishima/payment-simulation','/payment-simulation/[intentId]'].map(path=>policy(path,'disabled','Explicit simulation capability and authenticated test learner required; dedicated local payment-simulation QA covers enabled states.',{noindex:true})),
  policy('/courses/masa-banishima/testimonials/[image]', 'non-html', 'Original testimonial image bytes; default-off runtime flag and Production denial, private/no-store responses'),
  policy('/waitlist/opt-out', 'tokenized', 'Signed action link; unsigned GET returns clean non-indexable 400 HTML. Dedicated opt-out tests verify signed confirmation and POST validation.', {noindex: true}),
  policy('/courses/[slug]/waitlist', 'disabled', 'Waitlist rollout is disabled by default; dedicated waitlist CI verifies the enabled synthetic course matrix and noindex contract.', {noindex:true}),
  policy('/home', 'redirect', 'Permanent homepage alias', {destination: '/'}),
  policy('/courses/masa-banishima/overview', 'redirect', 'Permanent method-section alias', {destination: '/courses/masa-banishima#method'}),
  ...['/account', '/learn', '/learn/[courseId]', '/learn/[courseId]/[lessonId]', '/learn/[courseId]/survey', '/surveys/[standaloneSlug]'].map(protectedPage),
  ...['/learn/preview', '/learn/preview/dmama-haya'].map(path => policy(path, 'protected', 'requirePrivatePreview; never public by prefix or query', {noindex: true})),
  policy('/courses/dmama-haya', 'redirect', 'Existing proxy permanently redirects this former preview to the course catalog before page environment gates', {destination:'/courses',noindex:true}),
  policy('/admin/[[...segments]]', 'admin', 'Payload owns its separate HTML root'),
  ...['/courses/masa-banishima/payment-simulation/start','/payment-simulation/[intentId]/submit','/payment-simulation/[intentId]/state','/courses/chronic-dehydration/enroll/submit', '/admin/api/[...slug]', '/api/[...slug]', '/api/health', '/api/health/deep', '/healthz', '/site/updates', '/account/name',
    '/auth/masa-test', '/auth/google/attempt', '/auth/google/callback', '/auth/google/logout', '/auth/test-login',
    '/api/webhooks/brevo/[token]', '/api/webhooks/enroll', '/api/webhooks/grow/[token]', '/api/webhooks/grow-make/[secret]',
    '/courses/[slug]/consent/submit', '/courses/[slug]/interest/submit', '/courses/[slug]/waitlist/submit', '/courses/[slug]/screening/submit',
    '/courses/masa-banishima/consent/submit', '/courses/masa-banishima/screening/submit',
    '/robots.txt', '/sitemap.xml', '/icon.svg'].map(path => policy(path, 'non-html', 'Explicit API, POST-only form, redirect handler or machine document')),
]

export function routePattern(template: string): RegExp {
  const segments = template.split('/').filter(Boolean).map(part => {
    if (/^\[\[\.\.\..+\]\]$/.test(part)) return '(?:/.*)?'
    if (/^\[\.\.\..+\]$/.test(part)) return '/.+'
    if (/^\[.+\]$/.test(part)) return '/[^/]+'
    return '/' + part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  })
  return new RegExp('^' + (segments.join('') || '/') + '$')
}
export function routePolicyFor(path: string, policies = publicRoutePolicies): RoutePolicy | undefined {
  // Literal routes always beat parameters; a deep dynamic stage beats CMS catchall.
  const pathname = path.split(/[?#]/)[0]
  return [...policies].sort((a, b) => {
    const score = (v: string) => v.split('/').reduce((n, s) => n + (s.startsWith('[...') || s.startsWith('[[...') ? -100 : s.startsWith('[') ? 1 : s ? 10 : 0), 0)
    return score(b.template) - score(a.template)
  }).find(entry => routePattern(entry.template).test(pathname))
}

export async function allVisibleDocuments(payload: Pick<Payload, 'find'>, collection: 'site-pages' | 'site-articles' | 'site-systems' | 'site-journeys') {
  const docs: Record<string, unknown>[] = []
  let page = 1
  while (true) {
    const result = await payload.find({collection, overrideAccess: false, draft: false, depth: 0, limit: 100, page, sort: 'id'})
    docs.push(...result.docs as unknown as Record<string, unknown>[])
    if (!result.hasNextPage) break
    if (!result.nextPage || result.nextPage <= page) throw new Error('Non-advancing public pagination: ' + collection)
    page = result.nextPage
  }
  return docs
}

export type PublicOfferingFixture = {slug: string; interest?: boolean; screening?: boolean; consentRedirect?: boolean; title?: string; description?: string; landing?: boolean}
export type PublicURL = {path: string; template: string; expectedTitle?: string; expectedDescription?: string; expectedPublishedTime?: string; expectedImage?: string; noindex?: boolean; destination?: string; status?: number}
/** Offerings use their public marketing owner, not learner Courses access. The
 * caller supplies a fully paginated public projection; never use an admin probe. */
export async function enumeratePublicURLs(payload: Pick<Payload, 'find'>, offerings: readonly PublicOfferingFixture[] = []): Promise<PublicURL[]> {
  const records = await Promise.all(['site-pages', 'site-articles', 'site-systems', 'site-journeys'].map(collection => allVisibleDocuments(payload, collection as Parameters<typeof allVisibleDocuments>[1])))
  const urls = new Map<string, PublicURL>()
  const add = (path: string, expectedTitle?: string) => {
    const entry = routePolicyFor(path)
    if (!entry || entry.kind !== 'public') return
    urls.set(path, {path, template: entry.template, noindex: entry.noindex, expectedTitle})
  }
  for (const entry of publicRoutePolicies) if (entry.kind === 'public' && !entry.template.includes('[') && !entry.template.includes('/screening')) add(entry.template)
  for (const page of records[0]) if (typeof page.path === 'string') {
    const path = page.path === '/home' ? '/' : page.path
    // Static precedence must not assign CMS expectations to a landing or auth page.
    if (['/[...sitePath]', '/', '/about', '/water', '/systems'].includes(routePolicyFor(path)?.template || '')) {
      add(path, routePolicyFor(path)?.template === '/[...sitePath]' ? String((page.seo as {title?: string})?.title || page.title) : undefined)
    }
  }
  for (const article of records[1]) add('/articles/' + article.sourceId, String((article.seo as {title?: string; description?: string; landing?: boolean})?.title || article.title))
  for (const system of records[2]) if (contentIsVisible(siteSystemContent, system, new Date(), systemViewer) && typeof system.article === 'string' && system.article.trim()) add('/systems/' + system.slug, String((system.seo as {title?: string; description?: string; landing?: boolean})?.title || system.title))
  // Dedicated Masa HTML is available independently of a journey record.
  for (const suffix of ['/screening', '/screening/stop']) add('/courses/masa-banishima' + suffix)
  for (const offering of offerings) {
    if (!waitlistCourseAllowed(offering.slug)) continue
    const base = '/courses/' + encodeURIComponent(offering.slug)
    if (offering.interest) add(base + '/interest', offering.title)
    if (offering.landing === false) continue
    if (routePolicyFor(base)?.template === '/courses/[slug]') {
      add(base, offering.title)
      if (urls.has(base)) urls.get(base)!.expectedDescription = offering.description
    }
    add(base + '/welcome')
    if (offering.consentRedirect) urls.set(base + '/consent', {path: base + '/consent', template: '/courses/[slug]/consent', destination: base + '/screening', status: 307})
    else add(base + '/consent')
    if (offering.screening) {add(base + '/screening'); add(base + '/screening/stop')}
  }
  return [...urls.values()].sort((a, b) => a.path.localeCompare(b.path))
}

/** Public offering publication is independent of Courses learner access. Match
 * publicOffering's marketing predicate and its resolver; never read lessons or
 * use overrideAccess:true to make a learner course appear publicly published. */
export async function enumeratePublicOfferings(db: {query(text: string, values: unknown[]): Promise<{rows: Record<string, unknown>[]}>}): Promise<PublicOfferingFixture[]> {
  const offerings: PublicOfferingFixture[] = []
  let after = 0
  while (true) {
    const {rows} = await db.query(`SELECT id,title,slug,archived_at,registration_paused,interest_form_open,
      commerce_price_minor,commerce_currency,commerce_grow_page_url,commerce_grow_page_id,commerce_registration_mode,
      commerce_reconciled,commerce_opens_at,commerce_closes_at,landing_enabled,landing_published,
      landing_consent_revision,landing_screening_policy,landing_seo_title,landing_seo_description,landing_lead,
      schedule_dates_announced,schedule_starts_at,schedule_ends_at,schedule_intro_evening_at,schedule_intro_evening_cutoff,schedule_time_zone
      FROM courses WHERE id > $1 AND archived_at IS NULL AND ((landing_enabled=true AND landing_published=true) OR (interest_form_open=true AND registration_paused IS DISTINCT FROM true)) ORDER BY id LIMIT 100`, [after])
    if (!rows.length) break
    for (const row of rows) {
      const course = offeringFromRow(row), resolved = resolveCourseOffering(course, new Date(), {forceClosed: process.env.OFFERING_CHECKOUT_CLOSED === 'true'})
      if (!course.slug || !waitlistCourseAllowed(course.slug)) continue
      offerings.push({slug: course.slug, title: course.landing.seoTitle || course.title,
        description: course.landing.seoDescription || course.landing.lead,
        landing: course.landing.enabled === true && course.landing.published === true,
        interest: course.interestFormOpen === true && !course.registrationPaused && (!course.commerce?.reconciled || resolved.state === 'interest'), screening: !!course.landing.screeningPolicy,
        consentRedirect: resolved.state === 'open' && !!course.landing.screeningPolicy})
    }
    const next = Number(rows.at(-1)!.id)
    if (!Number.isSafeInteger(next) || next <= after) throw new Error('Non-advancing public offering pagination')
    after = next
  }
  return offerings
}
