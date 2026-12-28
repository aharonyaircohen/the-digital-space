import {isDeepStrictEqual} from 'node:util'
import type {PayloadRequest} from 'payload'
import {COURSE} from '../staging/chronic-dehydration-full-plan.mjs'

export const chronicDehydrationCourseData = {...COURSE, format: 'video' as const,
  state: 'published' as const, catalog: {display: 'hidden' as const}}

// Object identity cannot be supplied through REST/GraphQL context. The grant
// exists only while this exact course is inserted in the seed transaction.
const grants = new WeakSet<PayloadRequest>()
export async function withSeedCoursePublication<T>(req: PayloadRequest, insert: () => Promise<T>): Promise<T> {
  if (!await req.transactionID) throw new Error('Course seed requires a transaction')
  grants.add(req)
  try { return await insert() } finally { grants.delete(req) }
}

export function isSeedCoursePublication(req: PayloadRequest, data: Record<string, unknown> | undefined) {
  return grants.has(req) && Object.entries(chronicDehydrationCourseData).every(([key, value]) =>
    key === 'catalog' || isDeepStrictEqual(data?.[key], value)) && !data?.archivedAt &&
    (data?.catalog as {display?: unknown} | undefined)?.display === 'hidden'
}
