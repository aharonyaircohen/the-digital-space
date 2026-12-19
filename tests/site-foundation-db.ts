import {up as lifecycleUp} from '../migrations/20261218_160000_cms_lifecycle'
import {proveArticleCMS, proveArticleMigration} from './articles-db'
import {proveJourneyCMS} from './journey-cms-db'
import assert from 'node:assert/strict'
import {getPayload, type User} from 'payload'
import config from '../payload.config'
import {up, down} from '../migrations/20261215_190000_site_foundation'
import {up as articleUp} from '../migrations/20261215_210000_system_article'

if (process.env.APP_ENV && process.env.APP_ENV !== 'local') throw new Error('Local proof only')
if (new URL(process.env.DATABASE_URL || '').hostname !== '127.0.0.1') throw new Error('Loopback proof only')
const payload = await getPayload({config})
try {
  // The runner owns this disposable database. Do not exercise rollback against
  // editor content: assert that all site tables are empty before the round trip.
  for (const table of ['site_pages', 'site_menus', 'site_systems']) {
    const result = await payload.db.pool.query(`SELECT count(*)::int AS n FROM ${table}`)
    assert.equal(result.rows[0].n, 0, 'Migration proof requires empty owned site tables')
  }
  const args = {db: payload.db.drizzle, payload} as Parameters<typeof up>[0]
  await down(args)
  await up(args)
  await articleUp(args)
  await lifecycleUp(args)
  const admin = (await payload.find({collection: 'users', overrideAccess: true, limit: 1, where: {role: {equals: 'admin'}}})).docs[0]
  assert.ok(admin)
  await proveJourneyCMS(payload, admin)
  await proveArticleMigration(payload)
  await proveArticleCMS(payload, admin)
  const stamp = Date.now().toString(36)
  const page = await payload.create({collection: 'site-pages', overrideAccess: false, user: admin,
    draft: true, data: {title: 'CMS proof', path: `/proof-${stamp}`, sections: [{type: 'hero', title: 'First draft'}]}})
  const publicQuery = () => payload.find({collection: 'site-pages', overrideAccess: false, draft: false, where: {id: {equals: page.id}}})
  assert.equal((await publicQuery()).totalDocs, 0)
  await payload.update({collection: 'site-pages', id: page.id, overrideAccess: false, user: admin, data: {_status: 'published'}})
  assert.equal((await publicQuery()).docs[0].sections[0].title, 'First draft')
  await payload.update({collection: 'site-pages', id: page.id, overrideAccess: false, user: admin, draft: true,
    data: {sections: [{type: 'hero', title: 'Unpublished revision'}]}})
  assert.equal((await publicQuery()).docs[0].sections[0].title, 'First draft', 'Draft must not replace published copy')
  await payload.update({collection: 'site-pages', id: page.id, overrideAccess: false, user: admin, data: {_status: 'published', sections: [{type: 'hero', title: 'Published revision'}]}})
  assert.equal((await publicQuery()).docs[0].sections[0].title, 'Published revision')
  await assert.rejects(() => payload.create({collection: 'site-pages', overrideAccess: false, data: {title: 'Denied', path: '/denied', sections: [{type: 'hero', title: 'Denied'}]}}))
  await assert.rejects(() => payload.update({collection: 'site-pages', id: page.id, overrideAccess: false,
    user: {...admin, disabled: true} as User, data: {title: 'Denied'}}))
  const menu = await payload.create({collection: 'site-menus', overrideAccess: false, user: admin, draft: true,
    data: {title: 'Menu proof', key: `proof-${stamp}`, links: [{label: 'Home', href: '/'}]}})
  assert.equal((await payload.find({collection: 'site-menus', overrideAccess: false, where: {id: {equals: menu.id}}})).totalDocs, 0)
  const system = await payload.create({collection:'site-systems',overrideAccess:false,user:admin,draft:true,
    data:{title:'System draft proof',slug:`system-proof-${stamp}`,article:'# Draft body'}})
  const readSystem=()=>payload.find({collection:'site-systems',overrideAccess:false,draft:false,where:{id:{equals:system.id}}})
  assert.equal((await readSystem()).totalDocs,0)
  await payload.update({collection:'site-systems',id:system.id,overrideAccess:false,user:admin,data:{_status:'published',article:'# Published body'}})
  assert.equal((await readSystem()).docs[0].article,'# Published body')
  await payload.update({collection:'site-systems',id:system.id,overrideAccess:false,user:admin,draft:true,data:{article:'# Pending body'}})
  assert.equal((await readSystem()).docs[0].article,'# Published body')
  await payload.update({collection:'site-systems',id:system.id,overrideAccess:false,user:admin,data:{_status:'published',article:'# Published revision'}})
  assert.equal((await readSystem()).docs[0].article,'# Published revision')
  await assert.rejects(payload.update({collection:'site-systems',id:system.id,overrideAccess:false,data:{article:'# Denied'}}))
  await assert.rejects(payload.update({collection:'site-systems',id:system.id,overrideAccess:false,user:{...admin,disabled:true} as User,data:{article:'# Denied'}}))
  await assert.rejects(payload.update({collection:'site-systems',id:system.id,overrideAccess:false,user:admin,data:{article:'[unsafe](javascript:alert(1))'}}))
  console.log('PASS site-foundation-db: additive migration down/up, page draft/publish/edit isolation, anonymous and disabled-admin denial, menu draft isolation')
} finally { await payload.destroy() }
