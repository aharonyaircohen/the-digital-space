import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtemp, mkdir, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {publicRoutePolicies, routePolicyFor, allVisibleDocuments, enumeratePublicURLs, enumeratePublicOfferings} from '../site/public-route-policy.ts'
import {discoverRoutes, assertRouteCoverage, normalizedRoute, assertSocial, assertExcludedResponse, assertImageBytes, assertTokenizedResponse} from './public-social-metadata.integration.mjs'

test('filesystem discovery and exact registry are exhaustive in both directions', async () => {
  assertRouteCoverage(await discoverRoutes())
  assert.equal(new Set(publicRoutePolicies.map(p => p.template)).size, publicRoutePolicies.length)
})
test('groups, static precedence and narrow exclusions', () => {
  assert.equal(normalizedRoute('app/(learner)/systems/[slug]/page.tsx'), '/systems/[slug]')
  assert.equal(routePolicyFor('/courses/dmama-haya').kind, 'redirect')
  assert.equal(routePolicyFor('/courses/masa-banishima').template, '/courses/masa-banishima')
  assert.equal(routePolicyFor('/learn/preview/dmama-haya?step=lesson').kind, 'protected')
  assert.equal(routePolicyFor('/learn/new-public').template, '/learn/[courseId]')
  assert.equal(routePolicyFor('/future-legal').kind, 'public')
  assert.equal(routePolicyFor('/courses/synthetic/waitlist').noindex, true)
  assert.equal(routePolicyFor('/courses/synthetic/waitlist').kind, 'disabled')
  assert.equal(routePolicyFor('/courses/synthetic/waitlist/submit').kind, 'non-html')
  assert.equal(routePolicyFor('/courses/future/welcome').kind, 'public')
  assert.equal(routePolicyFor('/surveys/test').kind, 'protected')
  assert.equal(routePolicyFor('/courses/masa-banishima/testimonials/tali.jpg').kind, 'non-html')
  assert.throws(() => assertExcludedResponse({kind: 'protected', template: '/learn'}, 200, 'text/html'), /protected/)
  assert.throws(() => assertExcludedResponse({kind: 'non-html', template: '/healthz'}, 200, 'text/html'), /unexpected HTML/)
})
test('new static route without adapter or registry fails despite CMS catchall', async () => {
  const root = await mkdtemp(join(tmpdir(), 'public-social-route-'))
  await mkdir(join(root, 'app', '(new)', 'forgotten'), {recursive: true})
  await writeFile(join(root, 'app', '(new)', 'forgotten', 'page.tsx'), 'export default function Page(){return <h1>Forgotten</h1>}')
  const awaited = await discoverRoutes(root)
  assert.throws(() => assertRouteCoverage(awaited), /Unclassified/)
})
test('all CMS pages are paginated with anonymous access; new legal/system need no menu edits', async () => {
  const calls = []
  const find = async args => {
    calls.push(args)
    assert.equal(args.overrideAccess, false); assert.equal(args.draft, false)
    const docs = args.collection === 'site-pages' ? [{path: '/future-legal', title: 'Legal'}]
      : args.collection === 'site-systems' ? [{slug: args.page === 1 ? 'one' : 'automatically-discovered', title: 'System', _status: 'published', article: '# Public'}] : []
    return {docs, hasNextPage: args.collection === 'site-systems' && args.page === 1, nextPage: 2}
  }
  const urls = await enumeratePublicURLs({find})
  assert.ok(urls.some(p => p.path === '/future-legal'))
  assert.ok(urls.some(p => p.path === '/systems/automatically-discovered'))
  assert.ok(calls.some(p => p.page === 2))
  await assert.rejects(allVisibleDocuments({find: async () => ({docs: [], hasNextPage: true, nextPage: 1})}, 'site-pages'), /Non-advancing/)
})
const origin = 'http://127.0.0.1:8948'
const fields = {'og:title': 'Fixture', 'og:description': 'Specific fixture body', 'og:image': origin + '/images/test.jpg', 'og:url': origin + '/legal', 'og:type': 'website', 'og:locale': 'he_IL', 'twitter:card': 'summary_large_image', 'twitter:title': 'Fixture', 'twitter:description': 'Specific fixture body', 'twitter:image': origin + '/images/test.jpg'}
const html = values => '<html><head><link rel="canonical" href="' + origin + '/legal">' + Object.entries(values).map(([name, value]) => `<meta property="${name}" content="${value}">`).join('') + '</head><body></body></html>'
test('rendered-tag gate rejects omitted tags, relative images, stale inheritance and summary cards', () => {
  assertSocial(html(fields), {path: '/legal', expectedTitle: 'Fixture'}, origin, true)
  for (const key of Object.keys(fields)) {
    const missing = {...fields}; delete missing[key]
    assert.throws(() => assertSocial(html(missing), {path: '/legal'}, origin))
  }
  for (const mutation of [{'twitter:card': 'summary'}, {'og:image': '/relative.jpg', 'twitter:image': '/relative.jpg'}, {'og:title': 'Parent', 'twitter:title': 'Parent'}]) assert.throws(() => assertSocial(html({...fields, ...mutation}), {path: '/legal', expectedTitle: 'Fixture'}, origin))
  assert.throws(() => assertSocial(html(fields).replace('</head>', '<meta property="og:title" content="Conflict"></head>'), {path: '/legal'}, origin))
})

test('broken image bytes fail decoding and public offering keyset pagination advances', async () => {
  await assert.rejects(assertImageBytes(Buffer.from('not an image')))
  const pages = []
  const values = await enumeratePublicOfferings({query: async (sql, args) => {
    pages.push(args[0]); assert.match(sql, /landing_published=true/); assert.doesNotMatch(sql, /lessons|users|enrollments/)
    return {rows: args[0] === 0 ? [{id: 101, slug: 'fixture-first', title: 'First', landing_enabled: true, landing_published: true}] : args[0] === 101 ? [{id: 202, slug: 'fixture-last', title: 'Last', landing_enabled: true, landing_published: true}] : []}
  }})
  assert.deepEqual(pages, [0, 101, 202]); assert.deepEqual(values.map(v => v.slug), ['fixture-first', 'fixture-last'])
})

test('legacy interest-only marketing does not require public learner course or landing', async () => {
  const offerings = await enumeratePublicOfferings({query: async (_sql, [after]) => ({rows: after ? [] : [{id: 1, title: 'Interest only', slug: 'interest-only', interest_form_open: true, commerce_reconciled: false, landing_enabled: false, landing_published: false}]})})
  assert.equal(offerings[0].landing, false); assert.equal(offerings[0].interest, true)
  const urls = await enumeratePublicURLs({find: async () => ({docs: [], hasNextPage: false})}, offerings)
  assert.ok(urls.some(p => p.path === '/courses/interest-only/interest'))
  assert.ok(!urls.some(p => p.path === '/courses/interest-only'))
})

test('root canonical serialization treats origin and trailing slash identically', () => {
  const root = html({...fields, 'og:url': origin}).replace(`href="${origin}/legal"`, `href="${origin}"`)
  assertSocial(root, {path: '/', expectedTitle: 'Fixture'}, origin)
})


test('valid fallback cannot replace a configured article hero or its public description',()=>{
 const article={...fields,'og:url':origin+'/articles/17','og:type':'article'}
 const rendered=html(article).replace('href="'+origin+'/legal"','href="'+origin+'/articles/17"')
 assert.throws(()=>assertSocial(rendered,{path:'/articles/17',expectedImage:'/images/actual-hero.jpg'},origin),/content image parity/)
 assert.throws(()=>assertSocial(rendered,{path:'/articles/17',expectedDescription:'Actual public body'},origin),/content description parity/)
})

test('staging assertions share the app image policy for approved CDN paths and queries',()=>{
 for(const image of ['https://images.unsplash.com/photo-1?auto=format&w=1200','https://images.pexels.com/photos/17/photo.jpeg?auto=compress'])assertSocial(html({...fields,'og:image':image,'twitter:image':image}),{path:'/legal'},origin)
 for(const image of ['https://evil.test/image.jpg','/admin/api/media/file/private.jpg'])assert.throws(()=>assertSocial(html({...fields,'og:image':image,'twitter:image':image}),{path:'/legal'},origin))
})


test('unsigned waitlist opt-out is checked as a tokenized action, not an indexable page', async () => {
  const entry = routePolicyFor('/waitlist/opt-out')
  assert.equal(entry.kind, 'tokenized')
  assert.equal(entry.noindex, true)
  const urls = await enumeratePublicURLs({find: async () => ({docs: [], hasNextPage: false})})
  assert.ok(!urls.some(url => url.path === entry.template))
  assert.ok(urls.some(url => url.path === '/emails/unsubscribe'))
  const {invalidResponse} = await import('../app/emails/unsubscribe/view.ts')
  await assertTokenizedResponse(invalidResponse(), entry.template)
  for (const mutate of [
    response => new Response(response.body, {status: 200, headers: response.headers}),
    response => {response.headers.delete('x-robots-tag'); return response},
    response => {response.headers.delete('cache-control'); return response},
    response => {response.headers.delete('referrer-policy'); return response},
    async response => new Response((await response.text()).replaceAll('noindex', 'index'), {status: 400, headers: response.headers}),
  ]) await assert.rejects(assertTokenizedResponse(await mutate(invalidResponse()), entry.template))
})

test('offering marketing enumerates every newly added generic stage without widening legacy interest', async () => {
  const offerings = await enumeratePublicOfferings({query: async (_sql, [after]) => ({rows: after ? [] : [{
    id: 1, title: 'Synthetic offering', slug: 'fixture-screening', interest_form_open: false,
    commerce_reconciled: true, commerce_registration_mode: 'open', commerce_price_minor: 52000,
    commerce_currency: 'ILS', commerce_grow_page_id: 'fixture', commerce_grow_page_url: 'https://pay.grow.link/synthetic',
    landing_enabled: true, landing_published: true, landing_consent_revision: 'approved', landing_screening_policy: 'screening',
    landing_lead: 'Synthetic public description',
  }]})})
  const urls = await enumeratePublicURLs({find: async () => ({docs: [], hasNextPage: false})}, offerings)
  for (const suffix of ['', '/consent', '/welcome', '/screening', '/screening/stop']) {
    assert.ok(urls.some(url => url.path === '/courses/fixture-screening' + suffix), suffix)
  }
  assert.ok(!urls.some(url => url.path === '/courses/fixture-screening/interest'))
  assert.equal(urls.find(url => url.path === '/courses/fixture-screening/consent').destination, '/courses/fixture-screening/screening')
})
