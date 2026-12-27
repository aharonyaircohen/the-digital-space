import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {randomBytes} from 'node:crypto'
import sharp from 'sharp'
import {getPayload} from 'payload'
import config from '../payload.config.ts'
import {homeSeed, waterSeed, catalogSeed, menuSeeds, systemSeeds} from '../site/seed.ts'
import {buildSiteHome} from '../site/home.ts'
import {buildSystemsPage} from '../site/systems.ts'
import {journeySeedCopy} from '../site/journey.ts'
import {enumeratePublicURLs, enumeratePublicOfferings} from '../site/public-route-policy.ts'
import {unsubscribeUrl} from '../emails/links.ts'
import {saveConfiguration, setMode, createCohort} from '../waitlist/postgres.ts'
import {waitlistCopy} from '../waitlist/copy.ts'
import {safetyWording, safetyWordingVersion} from '../landing/site.ts'
import {marketingOptInWording, marketingOptInVersion} from '../landing/marketing-opt-in.ts'

const database = new URL(process.env.DATABASE_URL || '')
assert.ok(database.hostname === '127.0.0.1' && database.pathname === '/public_social_fixture' && process.env.PUBLIC_SOCIAL_FIXTURES && process.env.EMAIL_SENDING_ENABLED === 'false', 'Owned disposable public-social database only')
const payload = await getPayload({config})
try {
  assert.equal((await payload.count({collection: 'users'})).totalDocs, 0, 'fresh database required')
  const admin = await payload.create({collection: 'users', data: {email: 'admin@proof.invalid', password: randomBytes(24).toString('hex'), role: 'admin', disabled: false, name: 'Owned social fixture', testUser: true}})
  const options = {user: admin, overrideAccess: false}
  const local = '/images/social/brand-default.jpg'
  const localize = <T>(value: T): T => JSON.parse(JSON.stringify(value).replace(/https:\/\/images\.(?:unsplash|pexels)\.com\/[^"\s]+/g, local))
  for (const data of [buildSiteHome(homeSeed, catalogSeed), homeSeed, waterSeed, catalogSeed, buildSystemsPage(homeSeed, catalogSeed, systemSeeds[0].title)]) await payload.create({collection: 'site-pages', ...options, data: localize(data)})
  for (const data of menuSeeds) await payload.create({collection: 'site-menus', ...options, data})
  await payload.create({collection: 'site-journeys', ...options, data: {slug: 'masa-banishima', copy: journeySeedCopy, _status: 'published'}})
  for (const data of systemSeeds) await payload.create({collection: 'site-systems', ...options, data: localize({...data, seo: {...data.seo, image: local, description: 'Stale stored description'}})})
  // New public records are deliberately absent from sitemap/menu fixtures.
  for (const slug of ['fixture-system-with-image', 'fixture-system-without-image']) await payload.create({collection: 'site-systems', ...options, data: {slug, title: slug, description: 'Public fixture system description', article: '# Public fixture\n\nVisible system body.', _status: 'published', ...(slug.endsWith('with-image') ? {image: local} : {})}})
  for (const path of ['/fixture-legal', '/fixture-new-legal']) await payload.create({collection: 'site-pages', ...options, data: {path, title: path.slice(1), _status: 'published', sections: [{type: 'hero', title: path.slice(1), body: 'Visible legal fixture body for content parity.'}]}})
  const privateTitle = 'PRIVATE-SOCIAL-FIXTURE-DO-NOT-EXPOSE'
  await payload.create({collection: 'site-pages', ...options, draft: true, data: {path: '/fixture-draft', title: privateTitle, sections: [{type: 'hero', title: privateTitle}], _status: 'draft'}})
  const archived = await payload.create({collection: 'site-systems', ...options, data: {slug: 'fixture-archived', title: privateTitle, article: '# Private fixture', _status: 'published'}})
  await payload.update({collection: 'site-systems', id: archived.id, ...options, data: {archivedAt: new Date().toISOString(), archiveReason: 'Owned fixture only'}})
  await payload.create({collection: 'site-systems', ...options, draft: true, data: {slug: 'fixture-draft', title: privateTitle, article: '# Private fixture', _status: 'draft'}})
  const bytes = await sharp({create: {width: 1200, height: 630, channels: 3, background: '#182b32'}}).jpeg().toBuffer()
  const media = await payload.create({collection: 'site-article-media', ...options, data: {sourceKey: 'public-social-fixture'}, file: {data: bytes, mimetype: 'image/jpeg', name: 'social-fixture.jpg', size: bytes.length}})
  console.log('Owned fixture public media URL:', media.url)
  for (const sourceId of [900001, 900002,900003]) await payload.create({collection: 'site-articles', ...options, data: {sourceId, title: 'Article fixture ' + sourceId, topic: 'מים', publishedAt: '2026-01-01T00:00:00Z', body: '<p>Visible public article content for metadata parity.</p>', _status: 'published', ...(sourceId === 900001 ? {hero: media.id} : sourceId===900003?{seo:{image:media.url}}:{})}})
  const consent = await payload.create({collection: 'offering-policies', ...options, data: {key: 'social-consent', kind: 'consent', snapshot: {wording: safetyWording, wordingVersion: safetyWordingVersion, marketingWording: marketingOptInWording, marketingWordingVersion: marketingOptInVersion}, approvalReference: 'Owned synthetic fixture, existing approved wording only'}})
  const screening = await payload.create({collection: 'offering-policies', ...options, data: {key: 'social-screening', kind: 'screening', snapshot: {version: 'social-screening', draft: false, intro: 'Synthetic screening fixture', questions: [{id: 'fixture', text: 'Synthetic fixture question'}], stopTitle: 'Synthetic fixture stop', stopBody: 'Synthetic fixture information'}, approvalReference: 'Owned synthetic fixture only; no provider calls'}})
  for (const state of ['open', 'closed', 'interest', 'screening'] as const) await payload.create({collection: 'courses', ...options, data: {slug: 'fixture-' + state, title: 'Course fixture ' + state, format: 'document', state: 'draft', interestFormOpen: state === 'interest', commerce: {priceMinor: 52000, currency: 'ILS', growPageUrl: 'https://pay.grow.link/synthetic', growPageId: 'fixture', registrationMode: state === 'screening' ? 'open' : state}, landing: {enabled: true, published: true, heroTitle: 'Course fixture ' + state, lead: 'Visible course fixture lead', consentRevision: consent.key, ...(state === 'screening' ? {screeningPolicy: screening.key} : {})}}})
  await payload.create({collection: 'courses', ...options, data: {slug: 'fixture-disabled', title: privateTitle, format: 'document', state: 'draft', landing: {enabled: false, published: false}}})
  const learner = {email: 'learner@proof.invalid', password: randomBytes(24).toString('hex')}
  const enrolledLearner=await payload.create({collection: 'users', ...options, data: {...learner, name: privateTitle, role: 'learner', disabled: false, testUser: true}})
  const privateCourse=await payload.create({collection:'courses',...options,data:{slug:'fixture-private-course',title:privateTitle,format:'video',state:'draft'}})
  const protectedLessons=[]
  for(const [index,state] of ['released','future','draft'].entries()) {
    const privateLesson=privateTitle+'-'+state
    const privateVideo=state==='released'?'PRIVATESAFE':state==='future'?'PRIVATEFUTR':'PRIVATEDRFT'
    const lesson=await payload.create({collection:'lessons',...options,data:{course:privateCourse.id,title:privateLesson,state:state==='draft'?'draft':'published',position:index+1,youtubeUrl:'https://www.youtube.com/watch?v='+privateVideo,body:{root:{type:'root',version:1,direction:'rtl',format:'',indent:0,children:[{type:'paragraph',version:1,children:[{type:'text',text:privateLesson+'-BODY',version:1,detail:0,format:0,mode:'normal',style:''}],direction:'rtl',format:'',indent:0}]}},...(state==='future'?{publishAt:'2099-01-01T00:00:00Z'}:{})}})
    protectedLessons.push({path:`/learn/${privateCourse.id}/${lesson.id}`,status:state==='released'?307:404,forbidden:[privateLesson,privateVideo],...(state==='released'?{destination:`/learn/${privateCourse.id}?lesson=${lesson.id}`}:{})})
    if(state!=='released')protectedLessons.push({path:`/learn/${privateCourse.id}?lesson=${lesson.id}`,status:404,forbidden:[privateLesson,privateVideo]})
  }
  await payload.update({collection:'courses',id:privateCourse.id,...options,data:{state:'published'}})
  await payload.create({collection:'enrollments',...options,data:{course:privateCourse.id,user:enrolledLearner.id}})
  await assert.rejects(payload.create({collection:'site-pages',...options,data:{path:'/fixture-broken-image',title:'Invalid asset fixture',_status:'published',seo:{image:'/images/does-not-exist-fixture.jpg'},sections:[{type:'hero',title:'Invalid asset fixture'}]}}))
  assert.equal((await payload.count({collection:'site-pages',...options,where:{path:{equals:'/fixture-broken-image'}}})).totalDocs,0,'invalid afterChange publication must roll back')
  // Public marketing is independent from learner publication. Use the same row
  // resolver as publicOffering; keyset pagination never truncates the offerings.
  const offerings = await enumeratePublicOfferings(payload.db.pool)
  const urls = await enumeratePublicURLs(payload, offerings)
  for (const url of urls) {
    if (url.path.startsWith('/articles/')) {
      url.expectedImage=url.path==='/articles/900002'?'/images/social/brand-default.jpg':media.url!
      url.expectedDescription = 'Visible public article content for metadata parity.'
      url.expectedPublishedTime = '2026-01-01T00:00:00.000Z'
    }
    if (url.path.startsWith('/fixture-') && url.template === '/[...sitePath]') url.expectedDescription = 'Visible legal fixture body for content parity.'
    if (url.path.startsWith('/systems/fixture-system')) url.expectedDescription = 'Public fixture system description'
  }
  const unsubscribe = urls.find(url => url.path === '/emails/unsubscribe')!
  unsubscribe.path = new URL(unsubscribeUrl(process.env.SERVER_URL!, process.env.EMAIL_LINK_SECRET!, 1, 1)).pathname + new URL(unsubscribeUrl(process.env.SERVER_URL!, process.env.EMAIL_LINK_SECRET!, 1, 1)).search
  const stop = urls.find(url => url.path === '/courses/masa-banishima/screening/stop')!
  stop.destination = '/courses/masa-banishima'; stop.status = 307
  const denied = ['/account', '/learn', '/learn/999999', '/learn/999999/999999', '/learn/999999/survey', '/surveys/fixture', '/learn/preview', '/learn/preview?step=lesson', '/learn/preview/dmama-haya', '/learn/preview/dmama-haya?step=lesson', '/fixture-draft', '/systems/fixture-draft', '/systems/fixture-archived', '/systems/missing-fixture', '/articles/999999999', '/courses/fixture-disabled', '/courses/fixture-open/waitlist'].map(path => ({path, ...(!['/account', '/learn', '/learn/999999', '/learn/999999/999999', '/learn/999999/survey', '/surveys/fixture'].includes(path) ? {status: 404} : {})}))
  denied.push(...protectedLessons.flatMap(entry=>[{path:entry.path},...(entry.destination?[{path:entry.destination}]:[])]))
  // Separate from fixture-open: its disabled-route expectation remains unchanged.
  const waitlist = await payload.create({collection: 'courses', ...options, data: {slug: 'fixture-social-waitlist', title: 'Course fixture waitlist', format: 'document', state: 'draft', landing: {enabled: true, published: true, heroTitle: 'Course fixture waitlist', lead: 'Visible course fixture lead'}}})
  await saveConfiguration(payload.db.pool, waitlist.id, admin.id, {headline: waitlistCopy.headline, shortDescription: 'Visible course fixture lead', confirmationMessage: waitlistCopy.confirmation, wordingVersion: 'social-fixture', expectedRevision: 0})
  await setMode(payload.db.pool, waitlist.id, admin.id, {mode: 'waitlist', expectedRevision: 0})
  await createCohort(payload.db.pool, waitlist.id, admin.id, {key: 'next', label: 'Synthetic cohort'})
  await writeFile(process.env.PUBLIC_SOCIAL_FIXTURES!, JSON.stringify({urls, denied, forbidden: [privateTitle,'PRIVATESAFE','PRIVATEFUTR','PRIVATEDRFT'], learner,protectedLessons}))
  console.log('Prepared owned public-social fixture records and exhaustive URL inventory')
} finally {await payload.destroy()}
