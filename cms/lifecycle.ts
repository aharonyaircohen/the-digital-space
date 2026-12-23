import {enabledAdmin} from './admin.ts'
import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {APIError, type CollectionConfig, type CollectionBeforeChangeHook, type CollectionBeforeOperationHook, type Where} from 'payload'

export const activeContent: Where = {archivedAt: {exists: false}}
export const publicMedia: Where = {and: [activeContent, {unlisted: {not_equals: true}}]}
export const publishedContent: Where = {and: [{_status: {equals: 'published'}}, activeContent]}
export const protectedSlugs = ['site-articles', 'site-pages', 'site-menus', 'site-systems', 'site-journeys', 'courses', 'lessons', 'media', 'site-article-media'] as const
const mediaSlugs = new Set(['media', 'site-article-media'])
export const denyContentDelete = () => {throw new APIError('Retained content cannot be deleted. Use archive or draft.', 403)}

// Runs before Payload generates files or invokes deleteAssociatedFiles. Replacements
// are new upload records, explicitly selected by the editor; old IDs/bytes survive.
export const immutableUpload: CollectionBeforeOperationHook = async ({args, collection, operation}) => {
  const req = args.req
  const data = 'data' in args ? args.data as Record<string, unknown> | undefined : undefined
  if (operation === 'update') {
    const reject = (): never => {throw new APIError('Create a new upload and select it to replace retained media.', 400)}
    if (req?.file || req?.query?.uploadEdits) reject()
    const keys = ['filename', 'prefix', '_objectKey', 'sizes', 'url'].filter(key => data && Object.hasOwn(data, key))
    if (keys.length) {
      // The S3 adapter echoes the saved document after upload. Accept only an
      // identical, single-record metadata echo; the context flag grants no bypass.
      const id = 'id' in args ? args.id : undefined
      if (!req?.context?.skipCloudStorage || (typeof id !== 'string' && typeof id !== 'number')) reject()
      const stored = await req!.payload.findByID({collection: collection.slug, id: id as string | number, req, depth: 0}) as unknown as Record<string, unknown>
      if (keys.some(key => !isDeepStrictEqual(data![key], stored[key]))) reject()
    }
  }
  if (operation === 'create' && req?.file) req.file.name = `${randomUUID()}-${req.file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`
  return args
}

export function lifecycleChange(slug: string): CollectionBeforeChangeHook {
  return async ({data, originalDoc, req, operation}) => {
    if (req.user && !enabledAdmin(req)) throw new APIError('Administrator required.', 403)
    // Set actor in the same transaction used by SQL trigger audit, never globally.
    const transactionID = await req.transactionID
    if (transactionID && enabledAdmin(req)) {
      const adapter = req.payload.db as unknown as import('@payloadcms/db-postgres').PostgresAdapter
      const {sql} = await import('@payloadcms/db-postgres')
      await adapter.sessions[transactionID].db.execute(sql`SELECT set_config('cms.actor', ${String(req.user!.id)}, true)`)
    }
    const hadArchive = Boolean(originalDoc?.archivedAt)
    const hasArchive = Object.hasOwn(data, 'archivedAt') ? Boolean(data.archivedAt) : hadArchive
    if (hasArchive !== hadArchive) {
      if (!enabledAdmin(req)) throw new APIError('Administrator required for archive or restore.', 403)
      data.archivedAt = hasArchive ? new Date().toISOString() : null
      data.archivedBy = hasArchive ? req.user!.id : null
      if (hasArchive && originalDoc?._status) data._status = originalDoc._status
      if (!hasArchive) data.archiveReason = null
      if (slug === 'courses') {
        // Marketing lifecycle never revokes learner access or reopens forms.
        data.state = originalDoc.state
        data.registrationPaused = true
        data.interestFormOpen = false
        data.catalog = {...originalDoc.catalog, ...data.catalog, display: 'hidden'}
      } else if (slug === 'lessons') data.state = 'draft'
      else if (mediaSlugs.has(slug) && !hasArchive) data.unlisted = true
      else if (!mediaSlugs.has(slug) && !hasArchive) data._status = 'draft'
      if (hasArchive && mediaSlugs.has(slug)) {
        const references = await publishedMediaReferences(req.payload, slug, originalDoc)
        if (references.length) throw new APIError(`Media is used by published content: ${references.join(', ')}`, 409, {references})
      }
    } else {
      data.archivedAt = originalDoc?.archivedAt ?? null
      data.archivedBy = originalDoc?.archivedBy ?? null
    }
    if (typeof data.archiveReason === 'string' && data.archiveReason.length > 1000) throw new APIError('Archive reason exceeds 1000 characters.', 400)
    if (hasArchive) {
      if (slug === 'lessons') data.state = 'draft'
      if (slug === 'courses') {data.interestFormOpen = false; data.registrationPaused = true}
    }
    if (slug === 'courses' && originalDoc?.registrationPaused && data.registrationPaused !== false) data.registrationPaused = true
    if (slug === 'courses' && data.registrationPaused === false && originalDoc?.registrationPaused && (!enabledAdmin(req) || hasArchive)) throw new APIError('Administrator required to reopen registration.', 403)
    if (mediaSlugs.has(slug) && operation === 'update' && originalDoc) {
      for (const key of ['sourceHash', 'sourceKey']) if (Object.hasOwn(data, key) && data[key] !== originalDoc[key]) throw new APIError('Retained source identity is immutable.', 409)
      data.unlisted = !hasArchive && hadArchive ? true : originalDoc.unlisted ?? false
    }
    if (!mediaSlugs.has(slug)) {
      const merged = {...originalDoc, ...data}
      const publishing = !hasArchive && (merged._status === 'published' ||
        merged.state === 'published')
      for (const collection of ['media', 'site-article-media'] as const) {
        const result = await req.payload.find({collection, req, overrideAccess: true, depth: 0, pagination: false})
        for (const media of result.docs) {
          if (referencesMedia(merged, collection, {...media}) && (publishing || !referencesMedia(originalDoc ?? {}, collection, {...media})) && media.archivedAt) throw new APIError('Archived media cannot be selected or published.', 409)
        }
      }
    }
    return data
  }
}

/** One conservative reference model: relationship IDs, import maps, nested JSON,
 * rich text, HTML and URL fields. Filename matching also covers adapter URLs. */
export function referencesMedia(value: Record<string, unknown>, slug: string, media: Record<string, unknown>): boolean {
  const serialized = JSON.stringify(value)
  const relation = slug === 'media' ? value.attachment : value.hero
  const id = typeof relation === 'object' && relation !== null && 'id' in relation ? relation.id : relation
  const nested = (node: unknown): boolean => {
    if (!node || typeof node !== 'object') return false
    if (Array.isArray(node)) return node.some(nested)
    const record = node as Record<string, unknown>
    const relation = record.value && typeof record.value === 'object' ? (record.value as Record<string, unknown>).id : record.value
    return (record.relationTo === slug && String(relation) === String(media.id)) || Object.values(record).some(nested)
  }
  return nested(value) || String(id) === String(media.id) || (slug === 'site-article-media' && Object.values((value.assets as object) || {}).some(id => String(id) === String(media.id))) ||
    [media.url, media.filename].some(token => typeof token === 'string' && token.length > 0 && serialized.includes(token))
}

export async function publishedMediaReferences(payload: Pick<import('payload').Payload, 'find'>, slug: string, media: Record<string, unknown>) {
  const references: string[] = []
  for (const collection of protectedSlugs.filter(s => !mediaSlugs.has(s))) {
    const result = await payload.find({collection, overrideAccess: true, depth: 0, pagination: false,
      where: {and: [{[collection === 'courses' || collection === 'lessons' ? 'state' : '_status']: {equals: 'published'}}, activeContent]}})
    for (const doc of result.docs) {
      const value = doc as unknown as Record<string, unknown>
      if (referencesMedia(value, slug, media)) references.push(`${collection}/${doc.id}`)
    }
  }
  return references
}

export function protectContent(collection: CollectionConfig): void {
  const slug = collection.slug
  collection.endpoints = [...collection.endpoints || [], ...(['archive', 'restore'] as const).map(action => ({
    path: `/:id/${action}`, method: 'post' as const, handler: async (req: import('payload').PayloadRequest) => {
      if (!enabledAdmin(req)) throw new APIError('Administrator required.', 403)
      const id = String(req.routeParams?.id || '')
      const original = await req.payload.findByID({collection: slug as typeof protectedSlugs[number], id, req, overrideAccess: false, depth: 0})
      const body = await req.json?.() as {archiveReason?: string} | undefined
      const doc = await req.payload.update({collection: slug as typeof protectedSlugs[number], id, req, overrideAccess: false,
        data: {archivedAt: action === 'archive' ? new Date().toISOString() : null, archiveReason: body?.archiveReason,
          ...('_status' in original ? {_status: action === 'restore' ? 'draft' : original._status} : {})}})
      return Response.json(doc)
    },
  }))]
  collection.access = {...collection.access, delete: () => false}
  const hooks = collection.hooks ?? {}
  collection.hooks = {...hooks, beforeDelete: [denyContentDelete, ...hooks.beforeDelete ?? []],
    beforeChange: [...hooks.beforeChange ?? [], lifecycleChange(slug)],
    beforeOperation: [({args}) => {
      if ('draft' in args && args.draft && 'data' in args && args.data && Object.hasOwn(args.data, 'archivedAt')) throw new APIError('Use archive/restore outside a draft save.', 400)
      return args
    }, ...(mediaSlugs.has(slug) ? [immutableUpload] : []), ...hooks.beforeOperation ?? []]}
  if (slug === 'courses') collection.fields.push({name: 'registrationPaused', type: 'checkbox', defaultValue: false, label: 'Paid registration paused'})
  if (mediaSlugs.has(slug)) collection.fields.push({name: 'unlisted', type: 'checkbox', defaultValue: false, admin: {hidden: true}})
  collection.fields.push(
    {name: 'contentLifecycle', type: 'ui', admin: {position: 'sidebar', components: {Field: './app/(payload)/admin/_components/content-lifecycle#ContentLifecycle'}}},
    {name: 'archivedAt', label: 'Archived at', type: 'date', index: true, admin: {readOnly: true, position: 'sidebar', date: {pickerAppearance: 'dayAndTime'}}},
    {name: 'archivedBy', label: 'Archived by', type: 'relationship', relationTo: 'users', admin: {readOnly: true, position: 'sidebar'}},
    {name: 'archiveReason', label: 'Archive reason', type: 'textarea', maxLength: 1000, access: {read: ({req}) => enabledAdmin(req)}, admin: {position: 'sidebar'}},
  )
  // Public file serving also evaluates read access; admin sees archived rows for
  // restore. Relationship pickers exclude archived rows for every actor.
  for (const field of collection.fields) {
    if ('type' in field && field.type === 'upload') {
      const existing=field.filterOptions
      if(typeof existing==='function')field.filterOptions=async args=>{
        const filter=await existing(args)
        return filter===false?false:filter===true?activeContent:{and:[activeContent,filter]}
      }
      else field.filterOptions=existing?{and:[activeContent,existing]}:activeContent
    }
  }
}
