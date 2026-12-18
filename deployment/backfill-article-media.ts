import type {Payload} from 'payload'
import {createLocalReq, getPayload} from 'payload'
import {readMediaStorage} from '../staging/environment.ts'
import {articleDatabaseAdapter} from '../storage/article-bytes.ts'

// Explicit operator command: read existing metadata/bytes and fill absent byte rows.
// Never changes article content, ownership hashes, filenames or existing DB bytes.
export async function backfillArticleMedia(payload: Payload) {
  const storage = readMediaStorage()
  if (storage.kind !== 'disk') throw new Error('Article database backfill is only for non-R2 environments')
  const adapter = articleDatabaseAdapter(storage.directory)({collection: payload.collections['site-article-media'].config})
  let page = 1
  let recovered = 0
  let missing = 0
  do {
    const result = await payload.find({collection: 'site-article-media', overrideAccess: true, depth: 0, page, limit: 50})
    for (const doc of result.docs) {
      if (!doc.filename) {missing++; continue}
      const req = await createLocalReq({}, payload)
      const response = await adapter.staticHandler(req, {doc, params: {collection: 'site-article-media', filename: doc.filename}})
      if (response.status === 200) recovered++
      else if (response.status === 404) missing++
      else throw new Error('Unexpected article media backfill response')
    }
    if (!result.hasNextPage) break
    page++
  } while (true)
  payload.logger.info({recovered, missing, msg: 'Article media backfill complete'})
}
process.env.PAYLOAD_MIGRATING = 'true'
const {default: config} = await import('../payload.config')
const payload = await getPayload({config, disableOnInit: true})
try {await backfillArticleMedia(payload)} finally {await payload.destroy()}
