import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { assertRestoreTarget, backupSettings } from './backup-config.ts'
import { createDump, restoreScratch } from './backup-db.ts'
import { listBackups, uploadAndPrune } from './backup-storage.ts'
import { JobError, jobStep } from './job-error.ts'
import { runJob } from './job.ts'
import { backupObjects } from './retention.ts'

async function backup() {
  const restore = process.argv[2] === 'restore-check'
  const settings = await jobStep('config', () => backupSettings(process.env, restore))
  const {database, account, bucket, accessKeyId, secretAccessKey, prefix, sourceIdentity} = settings
  const client = new S3Client({endpoint:`https://${account}.r2.cloudflarestorage.com`, region:'auto', forcePathStyle:true,
    credentials:{accessKeyId, secretAccessKey}, requestChecksumCalculation:'WHEN_REQUIRED', responseChecksumValidation:'WHEN_REQUIRED'})
  const dir = await jobStep('config', () => mkdtemp(path.join(tmpdir(), 'course-backup-')))
  const file = path.join(dir, 'database.dump')
  try {
    if (restore) {
      await jobStep('download', async () => {
        const [latest] = backupObjects(await listBackups(client, settings), prefix).sort((a,b) => b.Key!.localeCompare(a.Key!))
        if (!latest?.Key) throw new Error('No backup is available')
        const {Body, Metadata} = await client.send(new GetObjectCommand({Bucket:bucket, Key:latest.Key}))
        if (!(Body instanceof Readable)) throw new Error('Backup object has no body')
        try {
          const source = Metadata?.['source-identity']
          if (!source || !/^[a-f0-9]{64}$/.test(source)) {
            if (!process.env.BACKUP_SOURCE_DATABASE_URL) throw new JobError('RESTORE_SOURCE_UNVERIFIED', 'config')
          }
          assertRestoreTarget(database, settings.sources, source)
          await pipeline(Body, createWriteStream(file, {mode:0o600}))
        } finally {
          Body.destroy()
        }
      })
      await jobStep('restore', () => restoreScratch(database, file))
    } else {
      const key = prefix + new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID() + '.dump'
      await jobStep('dump', () => createDump(database, file))
      // R2 encrypts objects server-side at rest automatically, including multipart uploads.
      await uploadAndPrune(client, settings, key, file, sourceIdentity)
    }
  } finally {
    client.destroy()
    await jobStep('cleanup', () => rm(dir, {recursive:true, force:true}))
  }
}

await runJob('backup', backup)
