import {fixturePNG} from './fixture-image.ts'
import {up as socialUp} from '../migrations/20261221_120000_article_social_image'
import {up as lifecycleUp} from '../migrations/20261218_160000_cms_lifecycle'
import assert from 'node:assert/strict'
import type {Payload} from 'payload'
import type {User} from '../payload-types'
import {resolveArticleAssets} from '../site/articles'
import {up, down} from '../migrations/20261216_120553_articles'
export async function proveArticleMigration(payload: Payload) {
  if (new URL(process.env.DATABASE_URL || '').hostname !== '127.0.0.1') throw new Error('Owned loopback only')
  for (const collection of ['site-articles', 'site-article-media'] as const) {
    assert.equal((await payload.count({collection})).totalDocs, 0, 'Migration proof requires empty owned fixtures')
  }
  const args = {db: payload.db.drizzle, payload} as Parameters<typeof up>[0]
  await down(args)
  await up(args)
  await lifecycleUp(args)
  await socialUp(args)
  await socialUp(args)
  assert.equal((await payload.db.pool.query("SELECT count(*)::int n FROM information_schema.columns WHERE table_name IN ('site_articles','_site_articles_v') AND column_name IN ('seo_image','version_seo_image')")).rows[0].n,2)
  console.log('PASS article additive migration down/up on empty owned fixtures')
}
export async function proveArticleCMS(payload: Payload, admin: User) {
  if (new URL(process.env.DATABASE_URL || '').hostname !== '127.0.0.1') throw new Error('Owned loopback only')
  const article = await payload.create({collection: 'site-articles', overrideAccess: false, user: admin, draft: true,
    data: {sourceId: 999999, title: 'Editorial proof', topic: 'מים', publishedAt: '2025-01-01T00:00:00Z', body: '<p>Draft</p>'}})
  const publicRead = () => payload.find({collection: 'site-articles', overrideAccess: false, draft: false, where: {id: {equals: article.id}}})
  assert.equal((await publicRead()).totalDocs, 0)
  await payload.update({collection: 'site-articles', id: article.id, overrideAccess: false, user: admin, data: {_status: 'published', body: '<p>Live</p>'}})
  assert.equal((await publicRead()).docs[0].body, '<p>Live</p>')
  await payload.update({collection: 'site-articles', id: article.id, overrideAccess: false, user: admin, draft: true, data: {body: '<p>Pending</p>'}})
  assert.equal((await publicRead()).docs[0].body, '<p>Live</p>')
  await assert.rejects(payload.update({collection: 'site-articles', id: article.id, overrideAccess: false, data: {body: '<p>Denied</p>'}}))
  await assert.rejects(payload.update({collection: 'site-articles', id: article.id, overrideAccess: false, user: {...admin, disabled: true}, data: {body: '<p>Denied</p>'}}))
  await payload.update({collection: 'site-articles', id: article.id, overrideAccess: false, user: admin, data: {_status: 'published', body: '<p>Final</p>'}})
  assert.equal((await publicRead()).docs[0].body, '<p>Final</p>')
  for (const sourceId of [1.5, 10_000_000_000]) {
    await assert.rejects(payload.create({collection: 'site-articles', overrideAccess: false, user: admin, draft: true,
      data: {sourceId, title: 'Invalid identity', topic: 'מים', publishedAt: '2025-01-01T00:00:00Z', body: '<p>Invalid</p>'}}))
  }
  const image = fixturePNG()
  const file = (name: string) => ({data: image, name, size: image.length, mimetype: 'image/png'})
  const asset = await payload.create({collection: 'site-article-media', overrideAccess: false, user: admin,
    data: {sourceKey: 'owned-editor-upload-proof', sourceHash: 'seed-hash'}, file: file('owned-original.png')})
  await assert.rejects(payload.update({collection: 'site-article-media', id: asset.id, overrideAccess: false,
    user: admin, data: {}, file: file('owned-replacement.png')}), /new upload/)
  const replacement = await payload.create({collection: 'site-article-media', overrideAccess: false, user: admin,
    data: {sourceKey: 'owned-editor-replacement-proof'}, file: file('owned-replacement.png')})
  assert.notEqual(replacement.filename, asset.filename, 'Replacement uses a new immutable key')
  assert.equal((await payload.findByID({collection: 'site-article-media', id: asset.id})).sourceHash, 'seed-hash',
    'Retained original preserves seed recovery provenance')
  const resolved = await resolveArticleAssets(payload, {'./media/original.png': asset.id, './media/replacement.png': replacement.id})
  assert.equal(resolved['./media/original.png'], asset.url)
  assert.equal(resolved['./media/replacement.png'], replacement.url)
  console.log('PASS article CMS native draft/publication, pending draft isolation, access denial')
}
