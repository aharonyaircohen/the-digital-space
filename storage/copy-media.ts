import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3'

type MediaObject = { bucket: string; key: string; contentType: string; size: number }

function isStatus(error: unknown, status: number) {
  return typeof error === 'object' && error !== null && '$metadata' in error
    && (error.$metadata as { httpStatusCode?: number })?.httpStatusCode === status
}

export async function copyMediaObject(client: S3Client, object: MediaObject, source?: Buffer) {
  const { bucket: Bucket, key: Key, contentType, size } = object
  if (source) {
    if (source.length !== size || size === 0) throw new Error('Local file size does not match the media record')
    try {
      await client.send(new PutObjectCommand({
        Bucket, Key, Body: source, ContentType: contentType, IfNoneMatch: '*',
      }))
      return 'copied'
    } catch (error) {
      if (!isStatus(error, 412)) throw error
    }
  }

  const metadata = await client.send(new HeadObjectCommand({ Bucket, Key })).catch(error => {
    if (isStatus(error, 404)) throw new Error('Object is missing and no local source was found')
    throw error
  })
  if (metadata.ContentLength !== size || metadata.ContentType !== contentType) {
    throw new Error('Existing object metadata does not match the media record')
  }
  if (source) {
    const { Body } = await client.send(new GetObjectCommand({ Bucket, Key }))
    if (!Body || !source.equals(await Body.transformToByteArray())) {
      throw new Error('Existing object differs from the local file')
    }
  }
  return 'already present'
}
