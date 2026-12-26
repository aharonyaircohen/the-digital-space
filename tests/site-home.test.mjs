import test from 'node:test'
import assert from 'node:assert/strict'
import {buildSiteHome, seedSiteHome, freshSection, homeContentPath, courseOverviewPath} from '../site/home.ts'
import {homeSeed, catalogSeed} from '../site/seed.ts'
import {readArticles} from '../site/articles.ts'

test('home has ordered approved brand sections and no course stages or results', () => {
  const page = buildSiteHome(homeSeed, catalogSeed)
  assert.equal(page.path, homeContentPath)
  assert.deepEqual(page.sections.map(s => s.anchor), ['space', 'space-key', 'explore', 'catalog', 'latest-articles', 'space-guidance', 'space-play'])
  assert.equal(page.sections.find(s => s.anchor === 'explore').entries.length, 3)
  assert.equal(page.sections.find(s => s.anchor === 'catalog').note, 'source:courses')
  assert.equal(page.sections.find(s => s.anchor === 'latest-articles').note, 'source:articles')
  assert.equal(page.sections.find(s => s.anchor === 'catalog').primaryHref, '/courses')
  assert.equal(page.sections.find(s => s.anchor === 'latest-articles').primaryHref, '/articles')
  assert.ok(page.sections.every(s => !['steps', 'stats', 'faq', 'cta'].includes(s.type)))
  assert.equal(page.sections[0].primaryHref, '/courses')
})

test('moving published course copy inserts only missing docs, without parent array identities', async () => {
  const original = structuredClone(homeSeed)
  original.sections.find(s => s.anchor === 'how').title = 'Editor changed title'
  original.sections.forEach((s, i) => {s.id = 'old-' + i; s.entries?.forEach((e, j) => {e.id = 'old-entry-' + j})})
  const rows = [original], writes = []
  const db = {
    async find({where}) {const docs = rows.filter(r => r.path === where.path.equals); return {docs, totalDocs: docs.length}},
    async create({data}) {rows.push(data); writes.push(data); return data},
    async update() {assert.fail('never overwrite')}, async delete() {assert.fail('never delete')},
  }
  await seedSiteHome(db, homeSeed, catalogSeed)
  assert.equal(writes.length, 2)
  const overview = rows.find(r => r.path === courseOverviewPath)
  assert.deepEqual(overview.sections.map(s => s.anchor), ['method', 'how', 'results', 'questions'])
  assert.equal(overview.sections[1].title, 'Editor changed title')
  assert.deepEqual(overview.sections, freshSection(original.sections.filter(s => ['method', 'how', 'results', 'questions'].includes(s.anchor))))
  rows[1]._status = 'draft'; rows[1].sections[0].title = 'Pending editor draft'
  const before = structuredClone(rows)
  await seedSiteHome(db, homeSeed, catalogSeed)
  assert.deepEqual(rows, before)
  assert.equal(writes.length, 2)
})

test('latest articles use bounded published access, stable newest-first ordering', async () => {
  let query
  await readArticles({async find(q) {query = q; return {docs: []}}}, undefined, 3)
  assert.equal(query.limit, 3)
  assert.equal(query.overrideAccess, false)
  assert.equal(query.draft, false)
  assert.deepEqual(query.sort, ['-publishedAt', '-sourceId'])
})
