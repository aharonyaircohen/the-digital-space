import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, mkdir, writeFile} from 'node:fs/promises'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {safeFilename, legacyArticleBytes} from '../storage/article-bytes.ts'
import {articleSource, sourceFile} from '../site/articles-source.ts'

test('article storage rejects traversal and accepts existing encoded filenames', () => {
  for (const name of ['', '.', '..', '../file', 'a/b', 'a\\b', 'a\0b']) assert.equal(safeFilename(name), false)
  assert.equal(safeFilename('aca-kabbalah-5008.png'), true)
})
test('immutable seed recovery requires exact source identity and hash', async () => {
  const directory = await mkdtemp(path.resolve('../seed-proof-'))
  const source = articleSource()[0]
  const media = source.metadata.media[0]
  const bytes = readFileSync(sourceFile(source.root, media.file))
  const sourceKey = `${source.post.wordpress_id}/${media.file}`
  const sourceHash = createHash('sha256').update(bytes).digest('hex')
  assert.deepEqual(await legacyArticleBytes(directory, {sourceKey, sourceHash}, 'seed.png'), bytes)
  for (const hash of [null, '', 'changed']) assert.equal(await legacyArticleBytes(directory, {sourceKey, sourceHash: hash}, 'seed.png'), null)
  assert.equal(await legacyArticleBytes(directory, {sourceKey: 'unknown', sourceHash}, 'seed.png'), null)
})
test('legacy disk bytes take priority over immutable seed and never require seed ownership', async () => {
  const directory = await mkdtemp(path.resolve('../legacy-proof-'))
  await mkdir(directory + '/articles')
  const bytes = Buffer.from('edited upload')
  await writeFile(directory + '/articles/editor.png', bytes)
  assert.deepEqual(await legacyArticleBytes(directory, {sourceHash: null}, 'editor.png'), bytes)
  assert.equal(await legacyArticleBytes(directory, {}, 'missing.png'), null)
})
