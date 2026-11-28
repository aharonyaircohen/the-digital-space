import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, S3Client, type _Object } from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'
import { createDump, required, restoreScratch } from './backup-db.ts'
import { runJob } from './job.ts'
import { backupObjects, expiredBackups } from './retention.ts'

async function backup() {
  const restore = process.argv[2] === 'restore-check'
  const database = required(restore ? 'BACKUP_RESTORE_DATABASE_URL' : 'DATABASE_URL')
  const account = required('BACKUP_R2_ACCOUNT_ID')
  const bucket = required('BACKUP_R2_BUCKET')
  const accessKeyId = required('BACKUP_R2_ACCESS_KEY_ID')
  const secretAccessKey = required('BACKUP_R2_SECRET_ACCESS_KEY')
  const prefix = required('BACKUP_R2_PREFIX')
  if (!/^[a-f0-9]{32}$/i.test(account) || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) ||
      !/^(?:[a-z0-9_-]+\/)+$/.test(prefix) || bucket === process.env.R2_BUCKET) {
    throw new Error('Backup storage must use a separate R2 bucket and a dedicated prefix')
  }
  const client = new S3Client({endpoint:`https://${account}.r2.cloudflarestorage.com`, region:'auto', forcePathStyle:true,
    credentials:{accessKeyId, secretAccessKey}, requestChecksumCalculation:'WHEN_REQUIRED', responseChecksumValidation:'WHEN_REQUIRED'})
  const dir = await mkdtemp(path.join(tmpdir(), 'course-backup-'))
  const file = path.join(dir, 'database.dump')
  const list = async () => {
    const objects: _Object[] = []
    let token: string | undefined
    do {
      const result = await client.send(new ListObjectsV2Command({Bucket:bucket, Prefix:prefix, ContinuationToken:token}))
      objects.push(...(result.Contents ?? []))
      token = result.NextContinuationToken
    } while (token)
    return objects
  }
  try {
    if (restore) {
      const [latest] = backupObjects(await list(), prefix).sort((a,b) => b.Key!.localeCompare(a.Key!))
      if (!latest?.Key) throw new Error('No backup is available under the configured prefix')
      const {Body} = await client.send(new GetObjectCommand({Bucket:bucket, Key:latest.Key}))
      if (!(Body instanceof Readable)) throw new Error('Backup object has no body')
      await pipeline(Body, createWriteStream(file, {mode:0o600}))
      await restoreScratch(database, file)
    } else {
      const key = prefix + new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID() + '.dump'
      await createDump(database, file)
      // R2 encrypts objects server-side at rest automatically, including multipart uploads.
      await new Upload({client, params:{Bucket:bucket, Key:key, Body:createReadStream(file),
        ContentType:'application/octet-stream'}, queueSize:2}).done()
      for (const expired of expiredBackups(await list(), prefix, key)) {
        await client.send(new DeleteObjectCommand({Bucket:bucket, Key:expired}))
      }
    }
  } finally {
    client.destroy()
    await rm(dir, {recursive:true, force:true})
  }
}

const restore = process.argv[2] === 'restore-check'
const names = ['BACKUP_R2_ACCOUNT_ID', 'BACKUP_R2_BUCKET', 'BACKUP_R2_ACCESS_KEY_ID', 'BACKUP_R2_SECRET_ACCESS_KEY',
  'BACKUP_R2_PREFIX', restore ? 'BACKUP_RESTORE_DATABASE_URL' : 'DATABASE_URL']
const missing = names.filter(name => !process.env[name])
if (missing.length) {
  // Log only known setting names and exit before opening a connection.
  console.error(JSON.stringify({event:'backup_config_missing', requestId:randomUUID(), settings:missing}))
  process.exitCode = 1
} else {
  await runJob('backup', backup)
}
