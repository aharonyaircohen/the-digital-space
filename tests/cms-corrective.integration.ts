import {fixturePNG} from './fixture-image.ts'
import {legacyOfferingFixture} from './legacy-offering-fixture.ts'
import assert from 'node:assert/strict'
import {getPayload, handleEndpoints} from 'payload'
import {Pool} from 'pg'
import config from '../payload.config.ts'
import {assertRestrictedRuntime} from '../cms/runtime-role.ts'

// These disposable database proofs exercise the opt-in strict role boundary.
process.env.ENFORCE_RESTRICTED_DB_ROLE = 'true'
import {protectedTables} from '../cms/protections.ts'
import {legacyArticleBytes} from '../storage/article-bytes.ts'
import {articleSource, sourceFile} from '../site/articles-source.ts'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'

const url = new URL(process.env.DATABASE_URL || '')
if (url.hostname !== '127.0.0.1' || !['55471', '55472'].includes(url.port) || url.pathname !== '/cms_phase1' || (!process.env.TMPDIR?.includes('/kod-cms-p1-work/') && !process.env.TMPDIR?.includes('/cms-phase1-proof/'))) throw new Error('Owned corrective disposable database only')
const payload = await getPayload({config})
const db = payload.db.pool
let count = 0
const pass = (s: string) => {count++; console.log(`PASS ${s}`)}
const stamp = Date.now()
const runtimeRole = `cms_corrective_${stamp}`
try {
  const admin = await payload.create({collection: 'users', data: {email: `corrective-${stamp}@example.test`, password: 'disposable-fixture-password', role: 'admin', name: 'Fixture', testUser: true, disabled: false}})
  const user = {...admin, collection: 'users' as const}
  const disabled = {...user, disabled: true}
  const image = fixturePNG()
  const media = await payload.create({collection: 'site-article-media', user, data: {sourceKey: `corrective-${stamp}`}, file: {name: 'corrective.png', data: image, size: image.length, mimetype: 'image/png'}})
  const article = await payload.create({collection: 'site-articles', user, data: {sourceId: stamp % 9_000_000_000 + 1, title: 'Fixture', topic: 'מים', body: '<p>Fixture</p>', publishedAt: new Date().toISOString(), _status: 'draft'}})
  for (const collection of ['courses', 'lessons', 'media', 'site-article-media', 'site-articles', 'site-pages'] as const) {
    await assert.rejects(payload.create({collection, user: disabled, overrideAccess: false, data: {} as never}))
  }
  await assert.rejects(payload.update({collection: 'site-articles', id: article.id, user: disabled, overrideAccess: true, data: {title: 'Bypass'}}), /Administrator/)
  await payload.update({collection: 'users', id: admin.id, data: {disabled: true}})
  // Authenticated disabled sessions must fail generic REST mutation as well.
  await payload.update({collection: 'users', id: admin.id, data: {disabled: false}})
  const login = await payload.login({collection: 'users', data: {email: admin.email, password: 'disposable-fixture-password'}})
  await payload.update({collection: 'users', id: admin.id, data: {disabled: true}})
  const disabledResponse = await handleEndpoints({config: await config, request: new Request(`http://127.0.0.1/admin/api/site-articles/${article.id}`, {method: 'PATCH', headers: {Authorization: `JWT ${login.token}`, 'Content-Type': 'application/json'}, body: JSON.stringify({title: 'Bypass'})})})
  assert.ok([401,403].includes(disabledResponse.status))
  await payload.update({collection: 'users', id: admin.id, data: {disabled: false}})
  pass('disabled admins denied generic Local API create/update, override update and authenticated REST PATCH')

  // Every persisted representation, both archive-first and publication-first.
  const refs = [
    ['assets', JSON.stringify({root:{children:[{type:'upload',relationTo:'site-article-media',value:{id:media.id}}]}})],
    ['hero_id', media.id], ['assets', JSON.stringify({'./fixture.png': media.id})],
    ['body', `<img src="/admin/api/site-article-media/file/${media.filename}">`],
  ] as const
  for (const [field, value] of refs) {
    await db.query(`UPDATE site_articles SET _status='draft',hero_id=NULL,assets=NULL,body='Fixture' WHERE id=$1`, [article.id])
    await payload.update({collection: 'site-articles', id: article.id, user, data: {hero: null, assets: null, body: 'Fixture', _status: 'draft', [field === 'hero_id' ? 'hero' : field]: field === 'assets' ? JSON.parse(String(value)) : value}})
    await db.query('UPDATE site_article_media SET archived_at=now() WHERE id=$1', [media.id])
    await assert.rejects(db.query("UPDATE site_articles SET _status='published' WHERE id=$1", [article.id]), /Archived media/)
    await assert.rejects(payload.update({collection: 'site-articles', id: article.id, user, data: {_status: 'published'}}), /Archived media/)
    await db.query('UPDATE site_article_media SET archived_at=NULL WHERE id=$1', [media.id])
    assert.equal((await db.query('SELECT unlisted FROM site_article_media WHERE id=$1',[media.id])).rows[0].unlisted,true)
    for (const value of [false,null]) await assert.rejects(db.query('UPDATE site_article_media SET unlisted=$1 WHERE id=$2',[value,media.id]),/explicit published reuse|not-null/)
    const response = await handleEndpoints({config: await config, request: new Request(`http://127.0.0.1/admin/api/site-article-media/file/${media.filename}`)})
    assert.ok([403,404].includes(response.status))
    await db.query("UPDATE site_articles SET _status='published' WHERE id=$1", [article.id])
    assert.equal((await db.query('SELECT unlisted FROM site_article_media WHERE id=$1',[media.id])).rows[0].unlisted,false)
    await assert.rejects(db.query('UPDATE site_article_media SET archived_at=now() WHERE id=$1',[media.id]), /published content/)
    pass(`${field}: unchanged draft publication rejects archived media, restore hides direct bytes, deliberate publication reuses atomically`)
  }
  await db.query("UPDATE site_articles SET _status='draft',hero_id=NULL,assets=NULL,body='Fixture' WHERE id=$1",[article.id])
  const page = await payload.create({collection: 'site-pages', user, data: {title: 'Fixture', path: `/corrective-${stamp}`, sections: [{type: 'richText', title: 'Fixture', entries: [{title: 'Fixture'}]}], _status: 'draft'}})
  const section = (await db.query('SELECT id FROM site_pages_sections WHERE _parent_id=$1',[page.id])).rows[0].id
  const entry = (await db.query('SELECT id FROM site_pages_sections_entries WHERE _parent_id=$1',[section])).rows[0].id
  for (const [table, id] of [['site_pages_sections',section],['site_pages_sections_entries',entry]] as const) {
    await db.query(`UPDATE "${table}" SET image=$1 WHERE id=$2`, [`/admin/api/site-article-media/file/${media.filename}`,id])
    await db.query('UPDATE site_article_media SET archived_at=now() WHERE id=$1',[media.id])
    await assert.rejects(db.query("UPDATE site_pages SET _status='published' WHERE id=$1",[page.id]),/Archived media/)
    await db.query(`UPDATE "${table}" SET image=NULL WHERE id=$1`,[id])
    await assert.rejects(db.query(`UPDATE "${table}" SET body=$1 WHERE id=$2`,[`<a href="${media.filename}">fixture</a>`,id]),/Archived media/)
    await db.query('UPDATE site_article_media SET archived_at=NULL WHERE id=$1',[media.id])
    await db.query(`UPDATE "${table}" SET image=$1 WHERE id=$2`,[media.filename,id])
    await db.query("UPDATE site_pages SET _status='published' WHERE id=$1",[page.id])
    await assert.rejects(db.query('UPDATE site_article_media SET archived_at=now() WHERE id=$1',[media.id]),/published content/)
    await db.query("UPDATE site_pages SET _status='draft' WHERE id=$1",[page.id])
    await db.query(`UPDATE "${table}" SET image=NULL,body=NULL WHERE id=$1`,[id])
    pass(`${table}: nested image/body forward and reverse protection`)
  }
  const course = await payload.create({collection: 'courses', user, data: {title: 'Fixture', slug: `corrective-${stamp}`, format: 'document', state: 'draft', catalog: {image: `https://images.unsplash.com/${media.filename}`}}})
  await db.query("UPDATE courses SET state='published' WHERE id=$1",[course.id])
  await assert.rejects(db.query('UPDATE site_article_media SET archived_at=now() WHERE id=$1',[media.id]),/published content/)
  await payload.update({collection: 'courses', id: course.id, user, data: {archivedAt: new Date().toISOString()}})
  const restored = await payload.update({collection: 'courses', id: course.id, user, data: {archivedAt: null, registrationPaused: false}})
  assert.equal(restored.registrationPaused,true)
  assert.equal(restored.state,'published')
  await payload.update({collection: 'courses', id: course.id, user, data: {registrationPaused: false}})
  assert.equal((await payload.findByID({collection: 'courses', id: course.id})).registrationPaused,false)
  pass('catalog image retained; course archive/restore closes registration while preserving learner state; deliberate later edit reopens')

  // Two real concurrent sessions exercise each lock ordering.
  for (const first of ['archive','publish']) {
    await db.query("UPDATE courses SET catalog_image=NULL WHERE id=$1",[course.id])
    await db.query("UPDATE site_articles SET _status='draft',hero_id=$1 WHERE id=$2",[media.id,article.id])
    const a=await db.connect(), b=await db.connect()
    try {
      await a.query('BEGIN'); await b.query('BEGIN')
      await a.query(first==='archive' ? 'UPDATE site_article_media SET archived_at=now() WHERE id=$1' : "UPDATE site_articles SET _status='published' WHERE id=$1",[first==='archive'?media.id:article.id])
      const blocked=b.query(first==='archive'?"UPDATE site_articles SET _status='published' WHERE id=$1":'UPDATE site_article_media SET archived_at=now() WHERE id=$1',[first==='archive'?article.id:media.id])
      const rejection=assert.rejects(blocked,/Archived media|published content/)
      await a.query('COMMIT'); await rejection; await b.query('ROLLBACK')
    } finally {a.release();b.release()}
    await db.query("UPDATE site_articles SET _status='draft' WHERE id=$1",[article.id])
    await db.query('UPDATE site_article_media SET archived_at=NULL WHERE id=$1',[media.id])
    pass(`concurrent ${first}-first serialized without invalid publication`)
  }
  const before = (await db.query('SELECT count(*)::int n FROM cms_lifecycle_audit')).rows[0].n
  const tx=await db.connect()
  try {await tx.query('BEGIN');await tx.query('UPDATE site_pages SET archived_at=now() WHERE id=$1',[page.id]);await tx.query('ROLLBACK')} finally {tx.release()}
  assert.equal((await db.query('SELECT count(*)::int n FROM cms_lifecycle_audit')).rows[0].n,before)
  const history=await db.query('SELECT * FROM cms_lifecycle_audit WHERE collection=$1 AND record_id=$2 ORDER BY id',['courses',String(course.id)])
  assert.ok(history.rows.some(r=>r.operation==='archive' && r.actor===String(admin.id) && r.old_state.state==='published'))
  assert.ok(history.rows.some(r=>r.operation==='restore' && r.old_state.archivedAt && r.old_hash && r.new_hash && r.operation_id))
  for (const sql of ['UPDATE cms_lifecycle_audit SET actor=actor','DELETE FROM cms_lifecycle_audit','TRUNCATE cms_lifecycle_audit']) await assert.rejects(db.query(sql),/immutable|Retained/)
  pass('transactional audit rollback, admin actor, prior state and permanent restore history; update/delete/truncate denied')

  // Legacy seed recovery without local files or durable bytes.
  const usedKeys=new Set((await db.query('SELECT source_key FROM site_article_media')).rows.map(r=>r.source_key))
  const source=articleSource().find(s=>s.metadata.media.some(m=>!usedKeys.has(`${s.post.wordpress_id}/${m.file}`)))!
  const seed=source.metadata.media.find(m=>!usedKeys.has(`${source.post.wordpress_id}/${m.file}`))!
  const original=await readFile(sourceFile(source.root,seed.file))
  const seedInserted=await db.query('INSERT INTO site_article_media(source_key,source_hash,filename,mime_type,created_at,updated_at) VALUES($1,$2,$3,$4,now(),now()) RETURNING id',
    [`${source.post.wordpress_id}/${seed.file}`,createHash('sha256').update(original).digest('hex'),`unmaterialized-${stamp}.png`,'image/png'])
  const seedMedia=await payload.findByID({collection:'site-article-media',id:seedInserted.rows[0].id,user})
  assert.equal((await db.query('SELECT count(*)::int n FROM article_media_bytes WHERE filename=$1',[seedMedia.filename])).rows[0].n,0)
  await payload.update({collection:'site-article-media',id:seedMedia.id,user,data:{archivedAt:new Date().toISOString()}})
  const seedRestored=await payload.update({collection:'site-article-media',id:seedMedia.id,user,data:{archivedAt:null}})
  assert.deepEqual(await legacyArticleBytes(`${process.env.TMPDIR}/absent-seed-directory`,{...seedRestored},seedRestored.filename!),original)
  pass('archive/restore preserves legacy source hash/key and recovers original seed with absent local files')

  // Fresh legacy entry points use the persistent closure even when global
  // registration remains open and stale clients POST directly.
  process.env.REGISTRATION_OPEN='true'
  const {legacyCheckoutIsActive}=await import('../landing/lifecycle.ts')
  const {recordConsentAndPaymentUrl}=await import('../landing/consent.ts')
  const {redeemFullDiscountCoupon}=await import('../landing/redeem.ts')
  const {submitInterest,findInterestCourse}=await import('../landing/interest.ts')
  const {POST:consentPOST}=await import('../app/(landing)/courses/masa-banishima/consent/submit/route.ts')
  const {POST:screeningPOST}=await import('../app/(landing)/courses/masa-banishima/screening/submit/route.ts')
  const existingLegacy=(await payload.find({collection:'courses',where:{slug:{equals:'masa-banishima'}},limit:1})).docs[0]
  if (!existingLegacy) {
    assert.equal(await legacyCheckoutIsActive(), true, 'Missing legacy configuration preserves marketing and form rendering')
    assert.equal((await recordConsentAndPaymentUrl({firstName:'Fixture',lastName:'Learner',email:`missing-${stamp}@example.test`,phone:null,scholarshipCode:null,marketingOptIn:false})).ok, false, 'Missing course cannot produce a payment URL')
  }
  // This block checks pre-expansion legacy behavior; ordinary new courses stay intentRequired.
  const legacy=existingLegacy ?? await legacyOfferingFixture({title:'Fixture',slug:'masa-banishima',announcedDates:{startsAt:'2027-01-01T18:00:00Z',endsAt:'2027-01-07T20:00:00Z'}})
  await payload.update({collection:'courses',id:legacy.id,user,data:{archivedAt:null}})
  await payload.update({collection:'courses',id:legacy.id,user,data:{registrationPaused:false}})
  assert.equal(await legacyCheckoutIsActive(),true)
  const fields={firstName:'Fixture',lastName:'Learner',email:`checkout-${stamp}@example.test`,phone:null,scholarshipCode:null,marketingOptIn:false}
  for(const archivedAt of [new Date().toISOString(),null]) {
    await payload.update({collection:'courses',id:legacy.id,user,data:{archivedAt}})
    // Force the separate legacy interest switch open, proving pause is its own gate.
    await db.query('UPDATE courses SET interest_form_open=true WHERE id=$1',[legacy.id])
    assert.equal(await legacyCheckoutIsActive(),false)
    assert.equal((await recordConsentAndPaymentUrl(fields)).ok,false)
    const redemption=await redeemFullDiscountCoupon({...fields,scholarshipCode:'FIXTUREONLY'},new Headers(),db)
    assert.equal(redemption.ok,false)
    if(!redemption.ok) assert.equal(redemption.error,(await import('../landing/coupon-errors.ts')).COUPON_ERRORS.unavailable)
    assert.equal(await findInterestCourse(payload,'masa-banishima'),null)
    let creates=0
    assert.equal((await submitInterest({name:'Fixture',email:fields.email,phone:null,marketingOptIn:false,honeypot:'',slug:'masa-banishima',ip:'127.0.0.1'}, {pool:db,create:async()=>{creates++}})).status,'not_found')
    assert.equal(creates,0)
    for(const post of [consentPOST,screeningPOST]) {
      const request=new Request('http://127.0.0.1/courses/masa-banishima/consent/submit',{method:'POST'})
      request.formData=async()=>{throw new Error('Closed registration read body')}
      assert.equal((await post(request)).status,303)
    }
  }
  await payload.update({collection:'courses',id:legacy.id,user,data:{registrationPaused:false}})
  assert.equal(await legacyCheckoutIsActive(),true)
  pass('archive and restore block consent URL, direct consent/screening POST, coupon and interest despite open global/interest switches; deliberate reactivation alone reopens')

  const endpointAuditBefore=(await db.query('SELECT count(*)::int n FROM cms_lifecycle_audit WHERE collection=$1 AND record_id=$2',['site_pages',String(page.id)])).rows[0].n
  for(const action of ['archive','restore']) {
    const response=await handleEndpoints({config:await config,request:new Request(`http://127.0.0.1/admin/api/site-pages/${page.id}/${action}`,{method:'POST',headers:{Authorization:`JWT ${login.token}`,'Content-Type':'application/json'},body:'{}'})})
    assert.equal(response.status,200)
  }
  assert.equal((await db.query('SELECT count(*)::int n FROM cms_lifecycle_audit WHERE collection=$1 AND record_id=$2',['site_pages',String(page.id)])).rows[0].n,endpointAuditBefore+2)
  await db.query('DELETE FROM _site_pages_v WHERE parent_id=$1',[page.id])
  assert.equal((await db.query('SELECT count(*)::int n FROM cms_lifecycle_audit WHERE collection=$1 AND record_id=$2',['site_pages',String(page.id)])).rows[0].n,endpointAuditBefore+2)
  pass('custom authenticated archive/restore endpoints append audit events that survive version pruning')

  for(const table of protectedTables) await assert.rejects(db.query(`TRUNCATE "${table}" CASCADE`),/Retained/)
  for(const sql of ["UPDATE article_media_bytes SET bytes='oops'::bytea", "UPDATE article_media_bytes SET filename='renamed'", 'TRUNCATE article_media_bytes']) await assert.rejects(db.query(sql),/immutable|Retained/)
  pass('SQL owner DML still rejects root truncation and immutable-byte overwrite/rename/truncation; role separation separately protects trigger DDL')

  // Explicit restricted role with no migration/owner membership.
  await assert.rejects(assertRestrictedRuntime(db),/Unsafe CMS/)
  await db.query(`CREATE ROLE ${runtimeRole} LOGIN PASSWORD 'fixture'`)
  await db.query(`GRANT CONNECT ON DATABASE cms_phase1 TO ${runtimeRole}`)
  await db.query(`GRANT USAGE ON SCHEMA public TO ${runtimeRole}`)
  await db.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO ${runtimeRole}`)
  await db.query(`REVOKE ALL ON cms_lifecycle_audit FROM ${runtimeRole}`)
  await db.query(`REVOKE UPDATE,DELETE,TRUNCATE ON article_media_bytes FROM ${runtimeRole}`)
  await db.query(`GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO ${runtimeRole}`)
  const runtimeURL = new URL(url.href)
  runtimeURL.username = runtimeRole
  runtimeURL.password = 'fixture'
  const runtime=new Pool({connectionString: runtimeURL.href})
  try {
    await assertRestrictedRuntime(runtime)
    for (const table of protectedTables) {
      await assert.rejects(runtime.query(`DELETE FROM "${table}"`),/Retained/)
      await assert.rejects(runtime.query(`TRUNCATE "${table}" CASCADE`),/permission denied|Retained/)
      await assert.rejects(runtime.query(`ALTER TABLE "${table}" DISABLE TRIGGER cms_retained_delete`),/owner/)
      await assert.rejects(runtime.query(`DROP TRIGGER cms_retained_delete ON "${table}"`),/owner/)
    }
    for (const sql of ["CREATE OR REPLACE FUNCTION cms_reject_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN OLD; END $$",'DROP FUNCTION cms_reject_delete() CASCADE',"UPDATE article_media_bytes SET bytes='oops'::bytea", "UPDATE article_media_bytes SET filename='renamed'", 'DELETE FROM article_media_bytes','TRUNCATE article_media_bytes','TRUNCATE cms_lifecycle_audit','UPDATE cms_lifecycle_audit SET actor=actor','DELETE FROM cms_lifecycle_audit']) await assert.rejects(runtime.query(sql),/permission denied|owner/)
    await runtime.query("UPDATE site_articles SET title='Runtime fixture' WHERE id=$1",[article.id])
    const retained=await db.query('SELECT bytes FROM article_media_bytes WHERE filename=$1',[media.filename])
    assert.deepEqual(retained.rows[0].bytes,image)
    pass('restricted runtime preflight passes; all roots resist delete/truncate/trigger DDL; functions/audit/bytes resist alteration; legitimate update succeeds with unchanged bytes')
  } finally {await runtime.end()}
  console.log(`Corrective integration: ${count}/${count}`)
} finally {await payload.destroy()}
