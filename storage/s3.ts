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
  return s3Storage({
    enabled: storage.kind === 'r2',
    alwaysInsertFields: true,
    bucket: storage.kind === 'r2' ? storage.bucket : '',
    // The adapter streams through Payload's existing collection read access.
    collections: { media: { signedDownloads: false }, 'site-article-media': {signedDownloads: false, prefix: 'articles'} },
    config: storage.kind === 'r2' ? r2ClientConfig(storage) : {},
  })
}
