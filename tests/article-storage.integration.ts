import assert from 'node:assert/strict'
import {mkdtemp, mkdir, writeFile, rename} from 'node:fs/promises'
import path from 'node:path'
import {buildConfig, getPayload, createLocalReq} from 'payload'
import {postgresAdapter, sql} from '@payloadcms/db-postgres'
import {up as migrateBytes} from '../migrations/20261218_120000_article_bytes.ts'
import {SiteArticleMedia} from '../site/articles.ts'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {articleSource, sourceFile} from '../site/articles-source.ts'
import {articleBytes} from '../storage/article-bytes.ts'
import {mediaStoragePlugin} from '../storage/s3.ts'
import {getFileHandler} from '../node_modules/payload/dist/uploads/endpoints/getFile.js'

const url = new URL(process.env.ARTICLE_TEST_DATABASE_URL || '')
if (url.hostname !== '127.0.0.1' || url.pathname !== '/article_proof' || url.port !== '55439') throw new Error('Owned isolated database only')
const directory = await mkdtemp(path.resolve('../article-proof-'))
const config = await buildConfig({secret: 'isolated-local-article-proof-secret-32',
  routes: {api: '/admin/api'},
  collections: [{slug: 'users', auth: true, fields: [{name: 'role', type: 'text'}, {name: 'disabled', type: 'checkbox'}]},
    {...SiteArticleMedia, upload: {...SiteArticleMedia.upload as object, staticDir: directory + '/articles'}}],
  plugins: [mediaStoragePlugin({kind: 'disk', directory})],
  db: postgresAdapter({pool: {connectionString: url.href}, push: true,
    afterSchemaInit: [({schema}) => {schema.tables.article_media_bytes = articleBytes; return schema}]}),
  typescript: {autoGenerate: false},
})
const payload = await getPayload({config})
let passed = 0
const pass = (name: string) => {passed++; console.log('PASS ' + name)}
try {
  const marker = new Error('owned migration rollback')
  await assert.rejects(payload.db.drizzle.transaction(async tx => {
    await tx.execute(sql`DROP TABLE article_media_bytes`)
    await migrateBytes({db: tx, payload, req: await createLocalReq({}, payload)} as unknown as Parameters<typeof migrateBytes>[0])
    await tx.execute(sql`INSERT INTO article_media_bytes (filename,bytes) VALUES ('migration-proof', ${Buffer.from('bytea')})`)
    const result = await tx.execute(sql`SELECT bytes FROM article_media_bytes WHERE filename='migration-proof'`)
    assert.deepEqual(result.rows[0].bytes, Buffer.from('bytea'))
    throw marker
  }), error => error === marker)
  pass('additive migration creates usable bytea storage in isolated transaction')
  const admin = await payload.create({collection: 'users', data: {email: 'admin' + Date.now() + '@example.test', password: 'owned-proof-long-password', role: 'admin', disabled: false, testUser: true}})
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
  const file = (name: string, data = bytes) => ({name, data, size: data.length, mimetype: 'image/png'})
  const serve = async (filename: string) => {
    const req = await createLocalReq({}, payload)
    req.routeParams = {collection: 'site-article-media', filename}
    return getFileHandler(req)
  }
  for (const user of [undefined, {...admin, role: 'learner'}, {...admin, disabled: true}]) {
    await assert.rejects(payload.create({collection: 'site-article-media', overrideAccess: false, user,
      data: {sourceKey: 'denied'}, file: file('denied.png')}))
  }
  pass('anonymous, learner and disabled admin upload denied')
  const asset = await payload.create({collection: 'site-article-media', overrideAccess: false, user: admin,
    data: {sourceKey: 'owned-upload-' + Date.now(), sourceHash: 'seed-hash'}, file: file('owned-' + Date.now() + '.png')})
  assert.match(asset.url!, /\/admin\/api\/site-article-media\/file\//)
  await mkdir(directory + '/articles', {recursive: true})
  await writeFile(directory + '/articles/unrelated-owned-fixture', 'owned')
  await rename(directory + '/articles', directory + '/wiped-owned-disk')
  const response = await serve(asset.filename!)
  assert.equal(response.status, 200)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes)
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  pass('real Payload file endpoint serves durable bytes after disk disappears')
  const replacementBytes = Buffer.concat([bytes, Buffer.from('replacement')])
  const replacement = await payload.update({collection: 'site-article-media', id: asset.id, overrideAccess: false, user: admin,
    data: {}, file: file('replacement-' + Date.now() + '.png', replacementBytes)})
  assert.equal(replacement.sourceHash, null)
  assert.deepEqual(Buffer.from(await (await serve(replacement.filename!)).arrayBuffer()), replacementBytes)
  assert.equal((await payload.db.drizzle.execute(sql`SELECT * FROM article_media_bytes WHERE filename = ${asset.filename}`)).rows.length, 0)
  pass('replacement updates bytes and clears seed ownership transactionally')
  const req = await createLocalReq({user: admin}, payload)
  const transactionID = await payload.db.beginTransaction()
  assert.ok(transactionID)
  req.transactionID = transactionID
  const rolled = await payload.create({collection: 'site-article-media', req,
    data: {sourceKey: 'rolled-back'}, file: file('rolled.png')})
  await payload.db.rollbackTransaction(await req.transactionID!)
  assert.equal((await payload.db.drizzle.execute(sql`SELECT * FROM article_media_bytes WHERE filename = ${rolled.filename}`)).rows.length, 0)
  assert.equal((await payload.find({collection: 'site-article-media', where: {sourceKey: {equals: 'rolled-back'}}})).totalDocs, 0)
  pass('metadata and bytes roll back together')
  await payload.db.drizzle.execute(sql`DELETE FROM article_media_bytes WHERE filename = ${replacement.filename}`)
  assert.equal((await serve(replacement.filename!)).status, 404)
  assert.equal((await serve('unknown.png')).status, 404)
  pass('missing editor upload and unknown asset return clean 404')
  await mkdir(directory + '/articles', {recursive: true})
  await writeFile(directory + '/articles/' + replacement.filename!, replacementBytes)
  assert.equal((await serve(replacement.filename!)).status, 200)
  await rename(directory + '/articles', directory + '/second-wiped-owned-disk')
  assert.deepEqual(Buffer.from(await (await serve(replacement.filename!)).arrayBuffer()), replacementBytes)
  pass('legacy disk read backfills Postgres and survives subsequent disk loss')
  const existingSeeds = await payload.find({collection: 'site-article-media', pagination: false})
  const keys = new Set(existingSeeds.docs.map(doc => doc.sourceKey))
  const source = articleSource().find(source => source.metadata.media.some(media => !keys.has(`${source.post.wordpress_id}/${media.file}`)))!
  const media = source.metadata.media.find(media => !keys.has(`${source.post.wordpress_id}/${media.file}`))!
  const seedBytes = readFileSync(sourceFile(source.root, media.file))
  const seed = await payload.create({collection: 'site-article-media', user: admin,
    data: {sourceKey: `${source.post.wordpress_id}/${media.file}`, sourceHash: createHash('sha256').update(seedBytes).digest('hex')},
    file: {data: seedBytes, size: seedBytes.length, name: 'seed-' + Date.now() + path.extname(media.file), mimetype: media.mime_type}})
  await payload.db.drizzle.execute(sql`DELETE FROM article_media_bytes WHERE filename = ${seed.filename}`)
  assert.deepEqual(Buffer.from(await (await serve(seed.filename!)).arrayBuffer()), seedBytes)
  await payload.update({collection: 'site-article-media', id: seed.id, user: admin, data: {}})
  await payload.db.drizzle.execute(sql`DELETE FROM article_media_bytes WHERE filename = ${seed.filename}`)
  assert.equal((await serve(seed.filename!)).status, 404)
  pass('verified immutable seed restores, editor-owned seed never restores')
  console.log(`Integration: ${passed}/${passed}`)
} finally {await payload.destroy()}
