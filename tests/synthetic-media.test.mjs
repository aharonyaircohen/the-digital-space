import assert from 'node:assert/strict'
import {test} from 'node:test'
import {isSyntheticFilename, findSyntheticMedia} from '../staging/synthetic-media.ts'

const original = 'synthetic.pdf'
const generated = '01234567-89ab-4cde-8f01-23456789abcd-' + original

test('synthetic media accepts legacy and immutable UUID keys only', () => {
  for (const key of [original, generated]) assert.equal(isSyntheticFilename(key, original), true)
  for (const key of [null, undefined, '../' + original, 'untrusted-' + original, generated + '.backup']) {
    assert.equal(isSyntheticFilename(key, original), false)
  }
})

function fixture(legacy, docs) {
  const calls = []
  return {calls, payload: {async find(args) {
    calls.push(args)
    return calls.length === 1 ? {docs: legacy ? [legacy] : []} : {docs, totalDocs: docs.length}
  }}}
}

test('synthetic media lookup scopes immutable keys to the course and transaction', async () => {
  const media = {id: 4, course: 3, filename: generated}
  const {payload, calls} = fixture(null, [media])
  const req = {transactionID: 'owned-transaction'}
  assert.equal(await findSyntheticMedia(payload, 3, original, req), media)
  assert.deepEqual(calls[1].where.and, [{course: {equals: 3}}, {filename: {contains: original}}])
  assert.equal(calls[1].req, req)
  assert.equal(calls[1].depth, 0)
})

test('synthetic media refuses collisions, ambiguity and inactive identities', async () => {
  await assert.rejects(findSyntheticMedia(fixture({course: 7}, []).payload, 3, original), /already in use/)
  await assert.rejects(findSyntheticMedia(fixture(null, [{}, {}]).payload, 3, original), /ambiguous/)
  for (const media of [{filename: 'other-' + original}, {filename: generated, archivedAt: '2026-01-01'}, {filename: generated, unlisted: true}]) {
    await assert.rejects(findSyntheticMedia(fixture(null, [media]).payload, 3, original), /unavailable/)
  }
  assert.equal(await findSyntheticMedia(fixture(null, []).payload, 3, original), undefined)
})

test('synthetic disk reuse retains bytes and refuses mismatches, symlinks and directories', async () => {
  const {mkdtemp, readFile, symlink, mkdir, writeFile} = await import('node:fs/promises')
  const {tmpdir} = await import('node:os')
  const path = await import('node:path')
  const {copySyntheticDiskMedia} = await import('../staging/synthetic-media.ts')
  const directory = await mkdtemp(path.join(tmpdir(), 'synthetic-media-'))
  const source = Buffer.from('retained PDF fixture')
  assert.equal(await copySyntheticDiskMedia(directory, generated, source), 'copied')
  assert.equal(await copySyntheticDiskMedia(directory, generated, source), 'already present')
  await assert.rejects(copySyntheticDiskMedia(directory, generated, Buffer.from('different PDF bytes')), /differs/)
  assert.deepEqual(await readFile(path.join(directory, generated)), source)
  await writeFile(path.join(directory, 'other.pdf'), source)
  await symlink(path.join(directory, 'other.pdf'), path.join(directory, 'link.pdf'))
  await assert.rejects(copySyntheticDiskMedia(directory, 'link.pdf', source))
  assert.deepEqual(await readFile(path.join(directory, 'other.pdf')), source)
  await mkdir(path.join(directory, 'directory.pdf'))
  await assert.rejects(copySyntheticDiskMedia(directory, 'directory.pdf', source), /differs/)
  await assert.rejects(copySyntheticDiskMedia(directory, '../outside.pdf', source), /Invalid/)
})
