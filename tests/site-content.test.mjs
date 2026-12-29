import test from 'node:test'
import assert from 'node:assert/strict'
import {homeSeed, waterSeed, catalogSeed, menuSeeds, systemSeeds} from '../site/seed.ts'
import {hasForbiddenSystemCopy} from '../site/manual-copy.ts'
import {hasForbiddenCopy, forbiddenWords} from '../site/validation.ts'
import {legacyJourneyDestination} from '../site/legacy.ts'
import {boundedSiteForm, siteRequestOrigin} from '../site/form.ts'
import {submitSiteInterest} from '../site/interest.ts'
import {SitePages} from '../site/collections.ts'

test('single seed contains complete editable copy and exact approved results', () => {
  assert.equal(hasForbiddenCopy([homeSeed, waterSeed, catalogSeed, menuSeeds]), false)
  assert.ok(systemSeeds.every(system => !hasForbiddenSystemCopy(system)))
  for (const word of forbiddenWords) assert.equal(hasForbiddenCopy({...homeSeed, title: word}), true)
  assert.equal(homeSeed.sections.length, 8)
  assert.equal(homeSeed.sections.find(s => s.type === 'faq').entries.length, 6)
  assert.ok(homeSeed.sections.find(s => s.anchor === 'method').body.includes('**דממה חיה** היא שיטה של עבודת נשימה פעילה, מעמיקה, מדורגת ורציפה, שבניתי בשביל כניסה לשקט.'))
  const stats = homeSeed.sections.find(s => s.type === 'stats')
  assert.deepEqual(stats.entries.map(e => [e.title,e.before,e.after]), [
    ['שקט פנימי',6.2,8.5],['חיוניות',6.8,8.3],['בהירות מחשבתית',6.8,8.2],['תחושה רגשית',7,8.3],
    ['איכות שינה',6.7,8],['נוחות נשימה',7,8.3],['ריכוז',7,8.2],['קלות בגוף',7.2,8.3],
  ])
  assert.equal(stats.note, 'ממוצעי סקר של משתתפים, n=6')
})

test('legacy root fragments preserve journey and tracking; home anchors stay home', () => {
  assert.equal(legacyJourneyDestination('#details', '?utm_source=fixture'), '/courses/masa-banishima?utm_source=fixture#details')
  for (const s of homeSeed.sections) assert.equal(legacyJourneyDestination('#' + s.anchor), null)
  assert.equal(legacyJourneyDestination(''), null)
  assert.equal(legacyJourneyDestination('#unknown'), null)
})

test('page paths remain permanent after creation', async () => {
  const hook = SitePages.hooks.beforeChange[0]
  assert.throws(() => hook({data: {path:'/new'}, originalDoc:{path:'/old'}}), /Permanent/)
  assert.deepEqual(await hook({data:{title:'New title'},originalDoc:{path:'/old'},req:{payload:{}}}), {title:'New title'})
})

test('signup request refuses foreign origins, oversized chunked bodies, malformed forms', async () => {
  const request = (body, origin = 'http://127.0.0.1:8977') => new Request('http://127.0.0.1:8977/site/updates', {method:'POST', headers:{origin,'content-type':'application/x-www-form-urlencoded'},body})
  assert.equal((await boundedSiteForm(request('name=Fixture'))).get('name'), 'Fixture')
  assert.equal(await boundedSiteForm(request('name=Fixture','https://foreign.example.invalid')), null)
  assert.equal((await boundedSiteForm(request('name=Fixture','https://staging.example.invalid'), 'https://staging.example.invalid')).get('name'), 'Fixture')
  assert.equal(await boundedSiteForm(request('name='+'x'.repeat(9000))), null)
})

function deps({enabled=true, count=0}={}) {
  const writes=[]
  const query=async sql => ({rows: sql.includes('GREATEST') ? [{count:String(count)}] : []})
  return {writes, payload:{find:async () => ({docs:[{sections:[{id:'signup', signup:{enabled,topic:'water',consentLabel:'Fixture consent'}}]}]}),
    create:async args => {writes.push(args)}, db:{pool:{connect:async()=>({query,release(){}})}}}}
}
const input={name:'Fixture',email:'signup@example.invalid',phone:null,marketingOptIn:true,honeypot:'',path:'/water',section:'signup',ip:'127.0.0.1'}
test('updates reuse interest evidence only; consent, honeypot, disabled gate and throttle', async () => {
  const d=deps()
  assert.equal(await submitSiteInterest(d.payload,input),'stored')
  assert.equal(d.writes.length,1)
  assert.equal(d.writes[0].collection,'course-interest')
  assert.equal(d.writes[0].data.source,'site_updates')
  assert.equal(d.writes[0].data.slug,'site-water')
  assert.equal(d.writes[0].data.marketingWording,'Fixture consent')
  assert.equal(d.writes[0].data.course,undefined)
  assert.equal(await submitSiteInterest(d.payload,{...input,marketingOptIn:false}),'invalid')
  assert.equal(await submitSiteInterest(d.payload,{...input,honeypot:'bot'}),'stored')
  assert.equal(d.writes.length,1)
  const closed=deps({enabled:false});assert.equal(await submitSiteInterest(closed.payload,input),'invalid');assert.equal(closed.writes.length,0)
  const limited=deps({count:5});assert.equal(await submitSiteInterest(limited.payload,input),'rate');assert.equal(limited.writes.length,0)
})

test('loopback signup uses actual host while hosted origin stays pinned', async () => {
  const request = new Request('http://localhost:8977/site/updates', {method:'POST',headers:{host:'127.0.0.1:8977',origin:'http://127.0.0.1:8977','content-type':'application/x-www-form-urlencoded'},body:'name=Fixture'})
  assert.equal(siteRequestOrigin(request), 'http://127.0.0.1:8977')
  assert.ok(await boundedSiteForm(request, siteRequestOrigin(request)))
  assert.equal(siteRequestOrigin(request, 'https://staging.example.invalid'), 'https://staging.example.invalid')
})
