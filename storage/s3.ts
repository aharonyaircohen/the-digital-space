import {cloudStoragePlugin} from '@payloadcms/plugin-cloud-storage'
import {articleDatabaseAdapter} from './article-bytes.ts'
import type { S3ClientConfig } from '@aws-sdk/client-s3'
import { s3Storage } from '@payloadcms/storage-s3'
import type { readMediaStorage } from '../staging/environment'

type MediaStorage = ReturnType<typeof readMediaStorage>
export type R2Storage = Extract<MediaStorage, { kind: 'r2' }>

export function r2ClientConfig(storage: R2Storage): S3ClientConfig {
  return {
    endpoint: storage.endpoint,
    region: 'auto',
    forcePathStyle: true,
    credentials: {
      accessKeyId: storage.accessKeyId,
      secretAccessKey: storage.secretAccessKey,
    },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  }
}

export function mediaStoragePlugin(storage: MediaStorage) {
  const r2 = s3Storage({
    enabled: storage.kind === 'r2',
    alwaysInsertFields: true,
    bucket: storage.kind === 'r2' ? storage.bucket : '',
    // The adapter streams through Payload's existing collection read access.
    collections: { media: { signedDownloads: false }, 'site-article-media': {signedDownloads: false, prefix: 'articles'} },
    config: storage.kind === 'r2' ? r2ClientConfig(storage) : {},
  })
  if (storage.kind === 'r2') return r2
  const database = cloudStoragePlugin({collections: {'site-article-media': {adapter: articleDatabaseAdapter(storage.directory)}}})
  return async (config: Parameters<typeof r2>[0]) => database(await r2(config))
}
