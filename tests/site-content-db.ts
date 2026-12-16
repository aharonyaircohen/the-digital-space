import {articleSource} from '../site/articles-source'
import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config'
import {seedSite} from '../site/seed'
import {submitSiteInterest} from '../site/interest'

if (new URL(process.env.DATABASE_URL || '').hostname !== '127.0.0.1' || process.env.APP_ENV === 'production') throw new Error('Loopback proof only')
const payload = await getPayload({config})
try {
  const snapshot = async () => {
    const result = await payload.db.pool.query(`SELECT 'course' AS kind,id,to_jsonb(c) AS data FROM courses c WHERE c.slug IS NULL OR c.slug NOT IN ('site-catalog-masa','site-catalog-water')
      UNION ALL SELECT 'user',id,to_jsonb(u) FROM users u
      UNION ALL SELECT 'enrollment',id,to_jsonb(e) FROM enrollments e ORDER BY kind,id`)
    return JSON.stringify(result.rows)
  }
  const protectedBefore = await snapshot()
  await seedSite(payload, true)
  for (const source of articleSource()) {
    const imported = (await payload.find({collection: 'site-articles', where: {sourceId: {equals: source.post.wordpress_id}}, depth: 1})).docs[0]
    assert.equal(imported.body, source.html)
    assert.equal(imported.topic, source.topic)
    assert.ok(imported.hero && typeof imported.hero === 'object' && imported.hero.url)
  }
  const home = (await payload.find({collection:'site-pages',where:{path:{equals:'/'}}})).docs[0]
  assert.ok(home)
  const priorTitle = home.title
  await payload.update({collection:'site-pages',id:home.id,data:{title:'Editor-owned fixture'}})
  await seedSite(payload, true)
  await seedSite(payload, true)
  assert.equal((await payload.findByID({collection:'site-pages',id:home.id})).title, 'Editor-owned fixture')
  assert.equal((await payload.count({collection:'site-pages',where:{path:{equals:'/'}}})).totalDocs,1)
  assert.equal((await payload.count({collection:'site-menus',where:{key:{equals:'primary'}}})).totalDocs,1)
  await payload.update({collection:'site-pages',id:home.id,data:{title:priorTitle}})
  const signup=home.sections.find(s=>s.signup?.enabled)
  assert.ok(signup?.id)
  const beforeEvents = await payload.db.pool.query('SELECT count(*)::int AS n FROM domain_events')
  const result=await submitSiteInterest(payload,{path:'/',section:signup.id,name:'CMS fixture',email:'cms-signup@example.invalid',phone:null,marketingOptIn:true,honeypot:'',ip:'127.0.0.79'})
  assert.equal(result,'stored')
  const record=(await payload.find({collection:'course-interest',where:{email:{equals:'cms-signup@example.invalid'}}})).docs[0]
  assert.equal(record.course,null)
  assert.equal(record.source,'site_updates')
  assert.equal(record.marketingWording,signup.signup?.consentLabel)
  assert.deepEqual((await payload.db.pool.query('SELECT count(*)::int AS n FROM domain_events')).rows,beforeEvents.rows)
  assert.equal(await snapshot(),protectedBefore,'Seed/signup must not change existing courses/users/enrollments')
  console.log('PASS site-content-db: seed idempotency, editor preservation, interest evidence/consent, no new events, existing courses/users/enrollments byte-identical')
} finally { await payload.destroy() }
