import { createReadStream } from 'node:fs'
import { DeleteObjectCommand, ListObjectsV2Command, type S3Client, type _Object } from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'
import { expiredBackups } from './retention.ts'
import { jobStep } from './job-error.ts'

type Destination = {bucket: string; prefix: string; keep: number}

export async function listBackups(client: S3Client, destination: Destination) {
  const objects: _Object[] = []
  let token: string | undefined
  do {
    const result = await client.send(new ListObjectsV2Command({
      Bucket: destination.bucket, Prefix: destination.prefix, ContinuationToken: token,
    }))
    objects.push(...(result.Contents ?? []))
    token = result.NextContinuationToken
  } while (token)
  return objects
}

export async function uploadAndPrune(client: S3Client, dest: Destination, key: string, file: string, sourceIdentity: string) {
  await jobStep('upload', async () => new Upload({client, queueSize: 2, params: {
    Bucket: dest.bucket, Key: key, Body: createReadStream(file), ContentType: 'application/octet-stream',
    Metadata: {'source-identity': sourceIdentity},
  }}).done())
  await jobStep('prune', async () => {
    for (const expired of expiredBackups(await listBackups(client, dest), dest.prefix, key, Date.now(), dest.keep)) {
      await client.send(new DeleteObjectCommand({Bucket: dest.bucket, Key: expired}))
    }
  })
}
