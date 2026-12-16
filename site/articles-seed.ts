import type {Payload} from 'payload'
import {readFileSync, mkdirSync, writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {readMediaStorage} from '../staging/environment.ts'
import path from 'node:path'
import {articleSource, sourceFile} from './articles-source.ts'
import {articleDescription} from './articles.ts'

export async function seedArticles(payload: Payload) {
  for (const source of articleSource()) {
    const sourceId = source.post.wordpress_id
    const existing = await payload.find({collection: 'site-articles', overrideAccess: true, limit: 1,
      where: {sourceId: {equals: sourceId}}})
    // Include drafts: an editor-owned document is never overwritten or republished.
    const assets: Record<string, string> = {}
    let hero: number | undefined
    for (const media of source.metadata.media) {
      const sourceKey = `${sourceId}/${media.file}`
      const found = await payload.find({collection: 'site-article-media', overrideAccess: true, limit: 1,
        where: {sourceKey: {equals: sourceKey}}})
      const data = readFileSync(sourceFile(source.root, media.file))
      const sourceHash = createHash('sha256').update(data).digest('hex')
      const doc = found.docs[0] || await payload.create({collection: 'site-article-media', overrideAccess: true,
        data: {sourceKey, sourceHash}, file: {data, size: data.length, mimetype: media.mime_type,
          name: `${sourceId}-${path.basename(media.file)}`}})
      // Render staging disk is ephemeral. Restore only missing, unchanged seed
      // files from the bundled originals, without touching editor-owned bytes/rows.
      const storage = doc.filename ? readMediaStorage() : null
      if (storage?.kind === 'disk' && doc.filename && doc.sourceHash === sourceHash
        && path.basename(doc.filename) === doc.filename) {
        const directory = path.join(storage.directory, 'articles')
        mkdirSync(directory, {recursive: true})
        try {writeFileSync(path.join(directory, doc.filename), data, {flag: 'wx'})}
        catch (error) {if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error}
      }
      if (!doc.url) throw new Error('Article media URL missing')
      assets[media.file] = doc.url
      assets['./' + media.file] = doc.url
      assets[media.source_url] = doc.url
      if (media === source.hero) hero = doc.id
    }
    if (existing.totalDocs) continue
    await payload.create({collection: 'site-articles', overrideAccess: true, data: {
      sourceId, title: source.title, topic: source.topic, body: source.html,
      // The export has WordPress wall-clock timestamps; preserve its date and time.
      publishedAt: source.metadata.published_at.replace(' ', 'T') + 'Z', hero, assets,
      seo: {title: source.title, description: articleDescription(source.html)}, _status: 'published',
    }})
  }
}
