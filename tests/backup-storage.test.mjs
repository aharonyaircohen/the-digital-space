import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {GetObjectCommand, S3Client} from '@aws-sdk/client-s3'
import {uploadAndPrune,listBackups} from '../ops/backup-storage.ts'
import {startS3Fixture} from './r2-fixture.mjs'

test('real SDK uploads multipart, paginates and prunes after a long outage while keeping seven backups', async () => {
  const fixture = await startS3Fixture()
  const dir = await mkdtemp(path.join(tmpdir(),'s3-backup-'))
  const dest = {bucket:'backup',prefix:'postgres/production/',keep:7}
  const client = new S3Client({endpoint:fixture.endpoint,region:'auto',forcePathStyle:true,
    credentials:{accessKeyId:'fixture-key',secretAccessKey:'fixture-secret'},
    requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED'})
  const key = n => dest.prefix + `2026-01-${String(n).padStart(2,'0')}T00-00-00-000Z-00000000-0000-0000-0000-000000000000.dump`
  const source = 'a'.repeat(64)
  try {
    for (let i=1;i<=9;i++) fixture.objects.set('/backup/' + key(i), {modified:new Date('2026-01-' + String(i).padStart(2,'0'))})
    fixture.objects.set('/backup/other/keep.dump', {modified:new Date('2020-01-01')})
    const file = path.join(dir,'fixture.dump')
    const bytes = Buffer.alloc(6 * 1024 * 1024, 73)
    await writeFile(file,bytes)
    await uploadAndPrune(client,dest,key(10),file,source)
    assert.deepEqual((await listBackups(client,dest)).map(item=>item.Key), [4,5,6,7,8,9,10].map(key))
    assert.equal(fixture.calls.filter(call=>call.query.has('partNumber')).length,2)
    assert.equal(fixture.calls.filter(call=>call.method==='DELETE').length,3)
    assert.ok(fixture.calls.some(call=>call.query.has('continuation-token')))
    assert.ok(fixture.objects.has('/backup/other/keep.dump'))
    const result = await client.send(new GetObjectCommand({Bucket:dest.bucket,Key:key(10)}))
    assert.equal(result.Metadata['source-identity'],source)
    assert.deepEqual(Buffer.from(await result.Body.transformToByteArray()),bytes)
  } finally {
    client.destroy()
    await new Promise(resolve=>fixture.server.close(resolve))
    await rm(dir,{recursive:true,force:true})
  }
})
