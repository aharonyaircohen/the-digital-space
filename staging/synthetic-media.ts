import {constants} from 'node:fs'
import {mkdir, open} from 'node:fs/promises'
import path from 'node:path'
import type { Payload, PayloadRequest } from 'payload'

// Older fixtures predate immutable uploads; new fixtures retain the generated key.
export function isSyntheticFilename(stored: string | null | undefined, original: string) {
  if (stored === original) return true
  if (!stored?.endsWith('-' + original)) return false
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(stored.slice(0, -original.length - 1))
}

export async function findSyntheticMedia(payload: Payload, courseId: number, filename: string, req?: PayloadRequest) {
  const legacy = (await payload.find({req, collection: 'media',
    where: {filename: {equals: filename}}, depth: 0, limit: 1})).docs[0]
  if (legacy && legacy.course !== courseId) throw new Error('Synthetic media filename is already in use')
  const candidates = await payload.find({req, collection: 'media', where: {and: [
    {course: {equals: courseId}}, {filename: {contains: filename}},
  ]}, depth: 0, limit: 2})
  if (candidates.totalDocs > 1) throw new Error('Synthetic media identity is ambiguous')
  const media = candidates.docs[0]
  if (media && (!isSyntheticFilename(media.filename, filename) || media.archivedAt || media.unlisted)) {
    throw new Error('Synthetic media identity is unavailable')
  }
  return media
}

// Match copyMediaObject semantics on disk: never truncate retained upload bytes.
export async function copySyntheticDiskMedia(directory: string, filename: string, source: Buffer) {
  if (!filename || filename === '.' || filename === '..' || /[\\/\0]/.test(filename)) throw new Error('Invalid synthetic media filename')
  await mkdir(directory, {recursive: true, mode: 0o700})
  const target = path.join(directory, filename)
  let created
  try {
    created = await open(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  if (created) {
    try { await created.writeFile(source) } finally { await created.close() }
    return 'copied'
  }
  const retained = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await retained.stat()
    if (!stat.isFile() || stat.size !== source.length || !source.equals(await retained.readFile())) {
      throw new Error('Existing synthetic media differs from the fixture')
    }
  } finally { await retained.close() }
  return 'already present'
}
