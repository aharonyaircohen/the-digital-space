import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdtempSync, writeFileSync, rmSync, readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
const require = createRequire(import.meta.url)
const {matrix, PAGES, ROUTE_COVERAGE, ENVIRONMENT_RESTRICTIONS} = require('../ops/qa/visual-pages.cjs')
const {allowedBrowserRequest, comparePng, originFor, validateManifest, run} = require('../ops/qa/visual-pr-gate.cjs')
const {encodePngForTest, STAGING_ORIGIN} = require('../ops/qa/visual-baseline.cjs')
const png = (delta = 0) => encodePngForTest({width: 2, height: 2, colorAt: (x, y) => [x * 100 + delta, y * 100, 0]})

test('all 23 audited screens plus 8 remaining brand templates have unique cells at 390/768/1280 in light/dark', () => {
  const cells = matrix()
  assert.equal(PAGES.length, 31)
  assert.equal(cells.length, 186)
  assert.equal(new Set(cells.map(c => c.file)).size, cells.length)
  for (const page of PAGES) {
    const group = cells.filter(c => c.key === page.key)
    assert.deepEqual(group.map(c => `${c.width}-${c.theme}`), ['390-light', '390-dark', '768-light', '768-dark', '1280-light', '1280-dark'])
    assert.ok(!/17530|17532/.test(page.route))
  }
})

test('PNG gate detects a material pixel, dimension changes, blank and invalid captures', () => {
  assert.equal(comparePng(png(), png()).ok, true)
  assert.equal(comparePng(png(), png(1)).ok, false)
  assert.equal(comparePng(png(), png(13)).ok, false)
  assert.equal(comparePng(png(), encodePngForTest({width: 3})).ok, false)
  assert.equal(comparePng(png(), Buffer.from('not a PNG')).ok, false)
  assert.equal(comparePng(encodePngForTest(), encodePngForTest()).ok, false)
})

test('reference is exact staging; comparison cannot compare staging to itself or target production', () => {
  assert.equal(originFor('record', STAGING_ORIGIN), STAGING_ORIGIN)
  assert.equal(originFor('compare', 'http://127.0.0.1:8899'), 'http://127.0.0.1:8899')
  assert.equal(originFor('compare', 'https://course-hub-private-preview-pr-42.onrender.com'), 'https://course-hub-private-preview-pr-42.onrender.com')
  for (const url of [STAGING_ORIGIN, 'https://example.com', 'https://other-team.onrender.com', 'https://course-hub-private-preview-pr-42.onrender.com/path', 'https://user:password@course-hub-private-preview-pr-42.onrender.com']) assert.throws(() => originFor('compare', url))
  assert.throws(() => originFor('record', 'http://127.0.0.1:8899'))
})

test('manifest validation fails on missing, duplicate or tampered reference cells', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'visual-pr-reference-'))
  try {
    const bytes = png()
    const cells = matrix().map(cell => ({...cell, sha256: crypto.createHash('sha256').update(bytes).digest('hex')}))
    for (const cell of cells) writeFileSync(path.join(directory, cell.file), bytes)
    const manifest = {schema: 1, origin: STAGING_ORIGIN, sha: 'a'.repeat(40), cells}
    validateManifest(manifest, directory)
    assert.throws(() => validateManifest({...manifest, cells: cells.slice(1)}, directory))
    assert.throws(() => validateManifest({...manifest, cells: [cells[1], ...cells.slice(1)]}, directory))
    writeFileSync(path.join(directory, cells[0].file), png(13))
    assert.throws(() => validateManifest(manifest, directory))
  } finally {rmSync(directory, {recursive: true})}
})

test('missing SHA, test login or partial comparison fails before a browser is launched', async () => {
  const config = {mode: 'compare', origin: 'http://127.0.0.1:8899', expectedSha: 'a'.repeat(40), email: 'qa@example.test', password: 'synthetic-only'}
  await assert.rejects(run({...config, expectedSha: ''}), /expected-build-sha/)
  await assert.rejects(run({...config, password: ''}), /credentials/)
  await assert.rejects(run({...config, widths: [390]}), /partial-comparison/)
})

test('every app page template is captured or has an explicit staging restriction', () => {
  const pages = readdirSync(new URL('../app', import.meta.url), {recursive: true}).filter(file => file.endsWith('/page.tsx')).sort()
  assert.deepEqual([...Object.keys(ROUTE_COVERAGE), ...Object.keys(ENVIRONMENT_RESTRICTIONS)].sort(), pages)
  for (const key of Object.values(ROUTE_COVERAGE)) assert.ok(PAGES.some(page => page.key === key), key)
  for (const reason of Object.values(ENVIRONMENT_RESTRICTIONS)) assert.ok(reason.length > 30)
})

test('browser guard blocks writes, encoded protected courses, cross-origin navigation and external telemetry', () => {
  const request = {method: 'GET', url: STAGING_ORIGIN + '/learn/4/10', navigation: true, resourceType: 'document'}
  assert.equal(allowedBrowserRequest(request, STAGING_ORIGIN), true)
  for (const change of [
    {method: 'POST'}, {method: 'DELETE'},
    {url: STAGING_ORIGIN + '/learn/17530'}, {url: STAGING_ORIGIN + '/learn/%31%37%35%33%32/1'},
    {url: STAGING_ORIGIN + '/learn/%2531%2537%2535%2533%2532'},
    {url: 'https://example.com/learn'},
    {url: 'https://example.com/track', navigation: false, resourceType: 'fetch'},
  ]) assert.equal(allowedBrowserRequest({...request, ...change}, STAGING_ORIGIN), false)
  assert.equal(allowedBrowserRequest({...request, url: 'https://images.unsplash.com/photo', navigation: false, resourceType: 'image'}, STAGING_ORIGIN), true)
})
