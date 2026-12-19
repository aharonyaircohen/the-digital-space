import {customType, pgTable, text} from 'drizzle-orm/pg-core'
import {sql, type PostgresAdapter} from '@payloadcms/db-postgres'
import type {PayloadRequest} from 'payload'
import type {Adapter} from '@payloadcms/plugin-cloud-storage/types'
import {readFile, open} from 'node:fs/promises'
import {constants} from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'

const bytea = customType<{data: Buffer; driverData: Buffer}>({dataType: () => 'bytea'})
// Registered with Drizzle so local schema push and deployed migrations agree.
export const articleBytes = pgTable('article_media_bytes', {
  filename: text('filename').primaryKey(), bytes: bytea('bytes').notNull(),
})
async function database(req: PayloadRequest, writing = false) {
  const adapter = req.payload.db as unknown as PostgresAdapter
  const id = await req.transactionID
  if (id) {
    const session = adapter.sessions?.[id]
    if (!session) throw new Error('Article media transaction unavailable')
    return session.db
  }
  if (writing) throw new Error('Article media writes require a transaction')
  return adapter.drizzle
}
export function safeFilename(filename: string) {
  return Boolean(filename && filename !== '.' && filename !== '..' && !/[\\/\0]/.test(filename))
}
export async function legacyArticleBytes(directory: string, doc: Record<string, unknown>, filename: string) {
  if (!safeFilename(filename)) return null
  try {
    const file = await open(path.join(directory, 'articles', filename), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const info = await file.stat()
      if (!info.isFile() || info.size > 8 * 1024 * 1024) throw new Error('Invalid legacy article file')
      return await file.readFile()
    } finally {await file.close()}
  } catch (error) {if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error}
  if (!doc.sourceHash || typeof doc.sourceKey !== 'string') return null
  const {articleSource, sourceFile} = await import('../site/articles-source.ts')
  for (const source of articleSource()) {
    const media = source.metadata.media.find(m => `${source.post.wordpress_id}/${m.file}` === doc.sourceKey)
    if (!media) continue
    const bytes = await readFile(sourceFile(source.root, media.file))
    return createHash('sha256').update(bytes).digest('hex') === doc.sourceHash ? bytes : null
  }
  return null
}
export const articleDatabaseAdapter = (directory: string): Adapter => () => ({
  name: 'article-postgres',
  async handleUpload({req, file}) {
    if (!safeFilename(file.filename)) throw new Error('Invalid article filename')
    const bytes = file.tempFilePath ? await readFile(file.tempFilePath) : file.buffer
    await (await database(req, true)).execute(sql`INSERT INTO article_media_bytes (filename, bytes)
      VALUES (${file.filename}, ${bytes}) ON CONFLICT (filename) DO NOTHING`)
  },
  async handleDelete() {
    // Retained immutable bytes: adapter cleanup must never purge history.
  },
  async staticHandler(req, {doc, headers, params: {filename}}) {
    if (!safeFilename(filename)) return new Response(null, {status: 404})
    // Payload omits doc when the read access result is the boolean true.
    doc ??= (await req.payload.find({collection: 'site-article-media', overrideAccess: false, req,
      depth: 0, limit: 1, where: {filename: {equals: filename}}})).docs[0]
    if (!doc || ((doc as Record<string, unknown>).archivedAt || (doc as Record<string, unknown>).unlisted)) return new Response(null, {status: 404})
    const record = doc as Record<string, unknown> & {id: number | string}
    const db = await database(req)
    const result = await db.execute(sql`SELECT bytes FROM article_media_bytes WHERE filename = ${filename}`)
    let bytes = result.rows[0]?.bytes as Buffer | undefined
    if (!bytes) {
      const recovered = await legacyArticleBytes(directory, doc, filename)
      if (!recovered) return new Response(null, {status: 404})
      // A stale read must never overwrite a replacement. Backfill only while the
      // metadata still owns this filename and seed identity (NULL is editor-owned).
      await db.execute(sql`INSERT INTO article_media_bytes (filename, bytes)
        SELECT ${filename}, ${recovered} FROM site_article_media
        WHERE id = ${doc.id} AND filename = ${filename}
        AND source_hash IS NOT DISTINCT FROM ${record.sourceHash ?? null}
        ON CONFLICT (filename) DO NOTHING`)
      const current = await db.execute(sql`SELECT bytes FROM article_media_bytes WHERE filename = ${filename}`)
      bytes = current.rows[0]?.bytes as Buffer | undefined
      if (!bytes) return new Response(null, {status: 404})
    }
    const responseHeaders = new Headers(headers)
    responseHeaders.set('Content-Type', typeof record.mimeType === 'string' ? record.mimeType : 'application/octet-stream')
    responseHeaders.set('X-Content-Type-Options', 'nosniff')
    responseHeaders.set('Cache-Control', 'no-cache')
    return new Response(new Uint8Array(bytes), {headers: responseHeaders})
  },
})
