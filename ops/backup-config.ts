import { createHash } from 'node:crypto'
import type { Environment } from './config.ts'
import { JobError } from './job-error.ts'

export function databaseIdentity(value: string) {
  const url = new URL(value)
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || url.pathname.length < 2 ||
      ['host','hostaddr','port','database','dbname','service'].some(key => url.searchParams.has(key))) {
    throw new JobError('CONFIG_INVALID', 'config')
  }
  return createHash('sha256').update(JSON.stringify([
    url.hostname.toLowerCase().replace(/\.$/, ''), Number(url.port || 5432), decodeURIComponent(url.pathname.slice(1)),
  ])).digest('hex')
}

export function assertRestoreTarget(target: string, sources: (string | undefined)[], archiveSource?: string) {
  const identity = databaseIdentity(target)
  if (identity === archiveSource || sources.some(source => source && databaseIdentity(source) === identity)) {
    throw new JobError('RESTORE_SOURCE_MATCH', 'config')
  }
}

export function backupSettings(env: Environment, restore: boolean) {
  const required = (name: string) => {
    const value = env[name]
    if (!value) throw new JobError('CONFIG_MISSING', 'config')
    return value
  }
  const database = required(restore ? 'BACKUP_RESTORE_DATABASE_URL' : 'DATABASE_URL')
  const sources = [env.DATABASE_URL, env.BACKUP_SOURCE_DATABASE_URL]
  const sourceIdentity = databaseIdentity(database)
  if (restore) assertRestoreTarget(database, sources)
  const account = required('BACKUP_R2_ACCOUNT_ID')
  const bucket = required('BACKUP_R2_BUCKET')
  const accessKeyId = required('BACKUP_R2_ACCESS_KEY_ID')
  const secretAccessKey = required('BACKUP_R2_SECRET_ACCESS_KEY')
  const prefix = required('BACKUP_R2_PREFIX')
  const keep = env.BACKUP_KEEP_LAST ?? '7'
  if (!/^[a-f0-9]{32}$/i.test(account) || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) ||
      !/^(?:[a-z0-9_-]+\/)+$/.test(prefix) || bucket === env.R2_BUCKET ||
      !/^\S+$/.test(accessKeyId) || !/^\S+$/.test(secretAccessKey) || !/^[1-9]\d{0,5}$/.test(keep)) {
    throw new JobError('CONFIG_INVALID', 'config')
  }
  return {database, sources, sourceIdentity, account, bucket, accessKeyId, secretAccessKey, prefix, keep: Number(keep)}
}
