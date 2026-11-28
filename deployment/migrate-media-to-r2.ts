import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import path from 'node:path'
import { S3Client } from '@aws-sdk/client-s3'
import { getPayload } from 'payload'
import { sanitizeFilename } from 'payload/shared'
import { mediaDirectory, readMediaStorage } from '../staging/environment'
import { r2ClientConfig } from '../storage/s3'
import { copyMediaObject } from '../storage/copy-media'

type MediaRecord = { id: number; filename: string | null; mime_type: string | null; filesize: number | string | null }

const storage = readMediaStorage()
if (storage.kind !== 'r2') throw new Error('Configure the target R2 bucket before migrating media')
if (!process.env.PAYLOAD_MEDIA_DIR) throw new Error('Set PAYLOAD_MEDIA_DIR to the existing media directory')
const directory = path.resolve(mediaDirectory())
// Prevent a local dev schema push while copying files.
process.env.PAYLOAD_MIGRATING = 'true'
const { default: config } = await import('../payload.config')
const payload = await getPayload({ config, disableOnInit: true })
const client = new S3Client(r2ClientConfig(storage))

async function readSource(filename: string, size: number) {
  let file
  try {
    file = await open(path.join(directory, filename), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size !== size) throw new Error('Local media must be a regular file of the recorded size')
    return await file.readFile()
  } finally {
    await file.close()
  }
}

try {
  let lastId = 0
  let copied = 0
  let alreadyPresent = 0
  for (;;) {
    const { rows } = await payload.db.pool.query<MediaRecord>(
      'SELECT id, filename, mime_type, filesize FROM media WHERE id > $1 ORDER BY id LIMIT 100',
      [lastId],
    )
    if (rows.length === 0) break
    for (const { id, filename, mime_type: contentType, filesize } of rows) {
      const size = Number(filesize)
      try {
        if (!filename || /[\\/]/.test(filename) || filename === '.' || filename === '..'
          || !contentType || !Number.isSafeInteger(size) || size <= 0) {
          throw new Error('Invalid filename, content type, or size')
        }
        const source = await readSource(filename, size)
        // Existing disk uploads have no cloud prefix and Media has no image variants.
        const result = await copyMediaObject(client, {
          bucket: storage.bucket, key: sanitizeFilename(filename), contentType, size,
        }, source)
        if (result === 'copied') copied++
        else alreadyPresent++
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error'
        throw new Error(`Media record ${id}: ${message}`)
      }
      lastId = id
    }
  }
  console.log(`Media migration complete. Copied: ${copied}. Already present: ${alreadyPresent}.`)
} finally {
  client.destroy()
  await payload.destroy()
}
