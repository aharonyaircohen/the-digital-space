import assert from 'node:assert/strict'
import type {Payload} from 'payload'
import type {User} from '../payload-types'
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
  console.log('PASS article CMS native draft/publication, pending draft isolation, access denial')
}
