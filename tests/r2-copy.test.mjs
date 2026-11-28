import assert from 'node:assert/strict'
import test from 'node:test'
import { S3Client } from '@aws-sdk/client-s3'
import { copyMediaObject } from '../storage/copy-media.ts'
import { startS3Fixture } from './r2-fixture.mjs'

test('private S3 migration is idempotent and refuses to overwrite different contents', async () => {
  const { server, endpoint } = await startS3Fixture()
  const client = new S3Client({
    endpoint, region: 'auto', forcePathStyle: true,
    credentials: { accessKeyId: 'fixture-key', secretAccessKey: 'fixture-secret' },
    requestChecksumCalculation: 'WHEN_REQUIRED',
  })
  const source = Buffer.from('%PDF fixture')
  const object = { bucket: 'test-bucket', key: 'lesson.pdf', size: source.length, contentType: 'application/pdf' }
  try {
    await assert.rejects(copyMediaObject(client, object), /no local source/)
    assert.equal(await copyMediaObject(client, object, source), 'copied')
    assert.equal(await copyMediaObject(client, object, source), 'already present')
    assert.equal(await copyMediaObject(client, object), 'already present')
    await assert.rejects(copyMediaObject(client, object, Buffer.alloc(source.length)), /differs/)
    assert.equal(await copyMediaObject(client, object, source), 'already present')
    const direct = await fetch(`${endpoint}/test-bucket/lesson.pdf`)
    assert.equal(direct.status, 403)
    await direct.text()
  } finally {
    client.destroy()
    await new Promise(resolve => server.close(resolve))
  }
})
