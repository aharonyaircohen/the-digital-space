import {fixturePNG} from './fixture-image.ts'
import assert from 'node:assert/strict'
import {getPayload, createLocalReq, handleEndpoints} from 'payload'
import config from '../payload.config.ts'
import {protectedSlugs} from '../cms/lifecycle.ts'
import {up} from '../migrations/20261218_160000_cms_lifecycle.ts'
import {readArticles} from '../site/articles.ts'
import {readCatalogEntries} from '../site/catalog.ts'
import {publicPathIsVisible} from '../cms/public-routes.ts'
import {journeySeedCopy} from '../site/journey.ts'
import {visibilitySql, courseContent, lessonContent, systemViewer} from '../content/visibility.ts'

const databaseURL = new URL(process.env.DATABASE_URL || '')
if (databaseURL.hostname !== '127.0.0.1' || databaseURL.port !== '55472' || databaseURL.pathname !== '/cms_phase1') throw new Error('Owned disposable CMS database only')
if (!process.env.TMPDIR?.includes('/kod-cms-p1-work/') && !process.env.TMPDIR?.includes('/cms-phase1-proof/')) throw new Error('Task TMPDIR required')
const payload = await getPayload({config})
let count = 0
const pass = (name: string) => {count++; console.log(`PASS ${name}`)}
try {
  const admin = await payload.create({collection: 'users', data: {email: `cms-${Date.now()}@example.test`, password: 'disposable-fixture-password-42', role: 'admin', name: 'Fixture', testUser: true, disabled: false}})
  const user = {...admin, collection: 'users' as const}
  const learner = await payload.create({collection: 'users', user, data: {email: `cms-learner-${Date.now()}@example.test`, name: 'Fixture', password: 'disposable-fixture-password-42', role: 'learner', testUser: true, disabled: false}})
  const course = await payload.create({collection: 'courses', user, data: {title: 'Fixture', slug: `cms-${Date.now()}`, format: 'document', state: 'draft', interestFormOpen: true,
    catalog: {display: 'open', title: 'Fixture', description: 'Fixture', href: `/courses/fixture-${Date.now()}`, image: 'https://images.unsplash.com/photo-fixture', formatLabel: 'Fixture', statusLabel: 'Fixture', buttonLabel: 'Fixture'}}})
  const body = {root: {type: 'root', version: 1, children: [{type: 'paragraph', version: 1, children: [{type: 'text', version: 1, text: 'Fixture'}]}], direction: null, format: '' as const, indent: 0}}
  const lesson = await payload.create({collection: 'lessons', user, data: {course: course.id, title: 'Fixture', position: 100, state: 'published', body}})
  await payload.update({collection: 'courses', id: course.id, user, data: {state: 'published'}})
  await payload.create({collection: 'enrollments', user, data: {user: learner.id, course: course.id}})
  const image = fixturePNG()
  const file = (name = 'fixture.png') => ({name, data: image, size: image.length, mimetype: 'image/png'})
  const media = await payload.create({collection: 'site-article-media', user, data: {sourceKey: `cms-${Date.now()}`}, file: file()})
  const pdf = Buffer.from(await (await import('./fixture-pdf.mjs')).minimalPDF().arrayBuffer())
  const attachment = await payload.create({collection: 'media', user, data: {course: course.id}, file: {name: 'fixture.pdf', data: pdf, size: pdf.length, mimetype: 'application/pdf'}})
  await payload.update({collection: 'lessons', id: lesson.id, user, data: {attachment: attachment.id}})
  const article = await payload.create({collection: 'site-articles', user, data: {sourceId: Date.now() % 9_000_000_000 + 1, title: 'Fixture', topic: 'מים', body: '<p>Fixture</p>', hero: media.id, publishedAt: new Date().toISOString(), _status: 'published'}})
  const page = await payload.create({collection: 'site-pages', user, data: {title: 'Fixture', path: `/fixture-${Date.now()}`, sections: [{type: 'richText', title: 'Fixture'}], _status: 'published'}})
  const menu = await payload.create({collection: 'site-menus', user, data: {title: 'Fixture', key: `fixture-${Date.now()}`, links: [{label: 'Fixture', href: page.path}], _status: 'published'}})
  const system = await payload.create({collection: 'site-systems', user, data: {title: 'Fixture', slug: `fixture-${Date.now()}`, _status: 'published'}})
  const previousJourney = (await payload.find({collection: 'site-journeys', limit: 1})).docs[0]
  const journey = previousJourney ? await payload.update({collection: 'site-journeys', id: previousJourney.id, user, data: {archivedAt: null, _status: 'published'}}) : await payload.create({collection: 'site-journeys', user, data: {slug: 'masa-banishima', copy: journeySeedCopy, _status: 'published'}})
  const fixtures = {'courses': course, 'lessons': lesson, 'media': attachment, 'site-article-media': media, 'site-articles': article, 'site-pages': page, 'site-menus': menu, 'site-systems': system, 'site-journeys': journey}
  const req = await createLocalReq({user}, payload)
  await up({db: payload.db.drizzle, payload, req} as Parameters<typeof up>[0])
  await up({db: payload.db.drizzle, payload, req} as Parameters<typeof up>[0])
  pass('additive migration is idempotent on schema-push database')
  for (const collection of protectedSlugs) {
    const id = fixtures[collection].id
    await assert.rejects(payload.delete({collection, id, user, overrideAccess: false}))
    await assert.rejects(payload.delete({collection, id, overrideAccess: true}), /Retained content/)
    const bulk = await payload.delete({collection, where: {id: {equals: id}}, overrideAccess: true})
    assert.equal(bulk.docs.length, 0)
    assert.ok(bulk.errors.length)
    await assert.rejects(payload.db.pool.query(`DELETE FROM "${collection.replaceAll('-', '_')}" WHERE id=$1`, [id]), /Retained content/)
    pass(`${collection}: access, Local API override, bulk and direct SQL delete denied`)
  }
  await assert.rejects(payload.update({collection: 'site-article-media', id: media.id, user, data: {archivedAt: new Date().toISOString()}}), /published content/)
  await assert.rejects(payload.db.pool.query('UPDATE site_article_media SET archived_at=now() WHERE id=$1', [media.id]), /published content/)
  await assert.rejects(payload.update({collection: 'media', id: attachment.id, user, data: {archivedAt: new Date().toISOString()}}), /published content/)
  pass('published article and lesson references reject archive through hooks and SQL')
  for (const actor of [undefined, {...user, role: 'learner' as const}, {...user, disabled: true}]) {
    await assert.rejects(payload.update({collection: 'site-pages', id: page.id, user: actor, overrideAccess: true, data: {archivedAt: new Date().toISOString()}}), /Administrator/)
  }
  await assert.rejects(payload.update({collection: 'site-pages', id: page.id, user, draft: true, data: {archivedAt: new Date().toISOString()}}), /outside a draft/)
  pass('archive denies anonymous, learner, disabled admin and draft-only lifecycle writes')
  for (const collection of ['site-pages', 'site-menus', 'site-systems', 'site-journeys', 'site-articles'] as const) {
    const id = fixtures[collection].id
    const archived = await payload.update({collection, id, user, data: {archivedAt: new Date().toISOString(), archivedBy: learner.id}})
    assert.equal(typeof archived.archivedBy === 'object' ? archived.archivedBy?.id : archived.archivedBy, admin.id)
    const publicRows = await payload.find({collection, overrideAccess: false, draft: false, where: {id: {equals: id}}})
    assert.equal(publicRows.totalDocs, 0)
    await payload.update({collection, id, user, data: {archivedAt: null, _status: 'published'}})
    assert.equal((await payload.findByID({collection, id, user, draft: false}))._status, 'draft')
    pass(`${collection}: archive hidden publicly, actor server-assigned, restore forces draft`)
  }
  assert.equal((await readArticles(payload)).some(doc => doc.id === article.id), false)
  assert.equal(await publicPathIsVisible(payload, page.path), false)
  pass('search/related article source and navigation projection exclude drafts/archives')
  await payload.update({collection: 'courses', id: course.id, user, data: {archivedAt: new Date().toISOString()}})
  for (const archivedAt of [new Date().toISOString(), null]) {
    const changed = await payload.update({collection: 'courses', id: course.id, user, data: {archivedAt}})
    assert.equal(changed.state, 'published')
    assert.equal(changed.interestFormOpen, false)
    assert.equal(changed.catalog?.display, 'hidden')
    assert.equal((await payload.findByID({collection: 'courses', id: course.id, user: learner, overrideAccess: false})).state, 'published')
    assert.ok(await payload.findByID({collection: 'lessons', id: lesson.id, user: learner, overrideAccess: false}))
    assert.ok(await payload.findByID({collection: 'media', id: attachment.id, user: learner, overrideAccess: false}))
  }
  assert.equal((await readCatalogEntries(payload)).some(doc => doc.href === course.catalog?.href), false)
  pass('course archive/restore preserves enrolled course/lesson/attachment access and never reopens marketing')
  await payload.update({collection: 'lessons', id: lesson.id, user, data: {archivedAt: new Date().toISOString()}})
  await assert.rejects(payload.findByID({collection: 'lessons', id: lesson.id, user: learner, overrideAccess: false}))
  assert.equal((await payload.findByID({collection: 'courses', id: course.id, user})).state, 'published')
  await payload.update({collection: 'lessons', id: lesson.id, user, data: {archivedAt: null}})
  assert.equal((await payload.findByID({collection: 'lessons', id: lesson.id, user})).state, 'draft')
  pass('lesson archive independently unpublishes; restore does not release it')
  await assert.rejects(payload.update({collection: 'site-article-media', id: media.id, user, data: {}, file: file('replacement.png')}), /new upload/)
  const replacement = await payload.create({collection: 'site-article-media', user, data: {sourceKey: `replacement-${Date.now()}`}, file: file()})
  assert.notEqual(replacement.filename, media.filename)
  const bytes = await payload.db.pool.query('SELECT bytes FROM article_media_bytes WHERE filename=ANY($1::text[])', [[media.filename, replacement.filename]])
  assert.equal(bytes.rows.length, 2)
  assert.deepEqual(bytes.rows[0].bytes, image)
  await assert.rejects(payload.db.pool.query('UPDATE site_article_media SET filename=$1 WHERE id=$2', ['overwrite.png', media.id]), /immutable/)
  await assert.rejects(payload.db.pool.query('DELETE FROM article_media_bytes WHERE filename=$1', [media.filename]), /Retained content/)
  pass('replacement gets a new immutable key/record and retains prior bytes')
  await payload.update({collection: 'site-article-media', id: media.id, user, data: {archivedAt: new Date().toISOString()}})
  await assert.rejects(payload.update({collection: 'site-articles', id: article.id, user, data: {_status: 'published'}}), /Archived media/)
  const fileResponse = await handleEndpoints({config: await config, request: new Request(`http://127.0.0.1/admin/api/site-article-media/file/${media.filename}`)})
  assert.ok([403,404].includes(fileResponse.status))
  pass('draft references survive but cannot publish archived media; public file delivery denied')
  await payload.update({collection:'site-article-media',id:media.id,user,data:{archivedAt:null}})
  assert.equal((await payload.find({collection:'site-article-media',overrideAccess:false,where:{id:{equals:media.id}}})).totalDocs,0,'restored media stays private')
  await payload.update({collection:'site-articles',id:article.id,user,data:{_status:'published'}})
  assert.equal((await payload.find({collection:'site-article-media',overrideAccess:false,where:{id:{equals:media.id}}})).totalDocs,1,'deliberate published reuse becomes public atomically')
  pass('publication validates public image in its transaction without blocking deliberate restored-media reuse')
  const login = await payload.login({collection: 'users', data: {email: admin.email, password: 'disposable-fixture-password-42'}})
  const rest = await handleEndpoints({config: await config, request: new Request(`http://127.0.0.1/admin/api/site-pages/${page.id}`, {method: 'DELETE', headers: {Authorization: `JWT ${login.token}`}})})
  assert.equal(rest.status, 403)
  pass('authenticated admin REST DELETE denied by real Payload handler')
  await payload.db.pool.query('DELETE FROM _site_pages_v WHERE parent_id=$1', [page.id])
  pass('Payload internal versions remain prunable')
  for (const descriptor of [courseContent, lessonContent]) {
    const sql = visibilitySql(descriptor, {alias: 'c', parameters: []}, systemViewer)
    assert.equal(sql.includes('archived_at'), descriptor === lessonContent)
  }
  console.log(`Integration: ${count}/${count}`)
} finally {await payload.destroy()}
