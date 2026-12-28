import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config'
import {catalogSeed, catalogMetadataSeed} from '../site/seed'
assert.equal(process.env.EMAIL_SENDING_ENABLED, 'false')
assert.equal(new URL(process.env.DATABASE_URL!).pathname, '/t76_free')
assert.equal(new URL(process.env.DATABASE_URL!).hostname, 'dpg-t76proof-b')
const payload = await getPayload({config})
try {
  const existing = await payload.find({collection:'site-pages',where:{path:{equals:'/courses'}},limit:1})
  if (!existing.totalDocs) await payload.create({collection:'site-pages',data:catalogSeed})
  for (const [index,catalog] of catalogMetadataSeed.entries()) {
    const slug = ['site-catalog-masa','site-catalog-water'][index]
    const offering = await payload.find({collection:'courses',where:{slug:{equals:slug}},limit:1})
    if (!offering.totalDocs) await payload.create({collection:'courses',data:{title:catalog.title,slug,state:'draft',format:'document',catalog}})
  }
  console.log('PASS local catalog fixture ready')
} finally {await payload.destroy()}
