import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config'
import {homeSeed, catalogSeed, catalogMetadataSeed} from '../site/seed'
import {buildSiteHome} from '../site/home'

// Run-owned migrated Docker DB only. Never invoke against deployed services.
const url = new URL(process.env.DATABASE_URL!)
assert.equal(url.hostname, 'dpg-t76proof-a')
assert.equal(url.pathname, '/t76_free')
assert.equal(process.env.EMAIL_SENDING_ENABLED, 'false')
const payload = await getPayload({config})
try {
  const card = (await payload.find({collection: 'courses', where: {slug: {equals: 'site-catalog-water'}}, overrideAccess: true})).docs[0]
  assert.equal(card.title, 'Synthetic metadata')
  await payload.update({collection: 'courses', id: card.id, data: {catalog: catalogMetadataSeed[1]}})
  for (const data of [buildSiteHome(homeSeed, catalogSeed), catalogSeed]) {
    const found = await payload.find({collection: 'site-pages', where: {path: {equals: data.path}}, overrideAccess: true})
    if (!found.docs.length) await payload.create({collection: 'site-pages', data, overrideAccess: true})
  }
  console.log('PASS owned UI fixtures ready')
} finally {await payload.destroy()}
