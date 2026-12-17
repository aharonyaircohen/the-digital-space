import test from 'node:test'
import assert from 'node:assert/strict'
import {buildSystemsPage, seedSystemsPage, systemsHeroAction} from '../site/systems.ts'
import {homeSeed, catalogSeed, systemSeeds} from '../site/seed.ts'
import {validPublicImage, hasForbiddenCopy} from '../site/validation.ts'

test('systems has CMS hero, image guide and links to both domains using existing copy/assets', () => {
  const page = buildSystemsPage(homeSeed, catalogSeed, systemSeeds[0].title)
  assert.equal(page.path, '/systems')
  assert.equal(page.sections[0].primaryHref, '/systems/manual-ro-vortex')
  assert.deepEqual(page.sections.map(s => s.type), ['hero', 'cards', 'richText'])
  assert.equal(page.sections[1].entries[0].href, '/systems/manual-ro-vortex')
  assert.equal(page.sections[1].entries[0].title, systemSeeds[0].title)
  assert.equal(page.sections[2].primaryHref, '/water')
  assert.equal(page.sections[2].secondaryHref, '/courses')
  assert.equal(validPublicImage(page.sections[1].entries[0].image), true)
  assert.ok(JSON.stringify(homeSeed).includes(page.sections[0].image))
  assert.equal(hasForbiddenCopy(page), false)
})

test('site seed creates systems once and preserves editor drafts on repeated runs', async () => {
  const rows = new Map(), writes = []
  const payload = {
    async find({collection, where}) {
      const docs = (rows.get(collection) || []).filter(r => Object.entries(where || {}).every(([k,v]) => r[k] === v.equals))
      return {docs, totalDocs: docs.length}
    },
    async create({collection, data}) { const list = rows.get(collection) || []; list.push(structuredClone(data)); rows.set(collection, list); writes.push(collection); return data },
    async update() {assert.fail('never update')}, async delete() {assert.fail('never delete')},
  }
  await seedSystemsPage(payload, homeSeed, catalogSeed, systemSeeds[0].title)
  const page = rows.get('site-pages').find(p => p.path === '/systems')
  assert.ok(page)
  page._status = 'draft'; page.sections[0].title = 'Editor draft'
  const before = JSON.stringify([...rows]), count = writes.length
  await seedSystemsPage(payload, homeSeed, catalogSeed, systemSeeds[0].title)
  assert.equal(JSON.stringify([...rows]), before)
  assert.equal(writes.length, count)
})

test('legacy systems hero opens the manual without mutating CMS copy or unrelated links', () => {
  const hero = {type: 'hero', primaryHref: '#guides', primaryLabel: 'לפתוח את המדריך'}
  assert.deepEqual(systemsHeroAction(hero), {...hero, primaryHref: '/systems/manual-ro-vortex'})
  assert.equal(hero.primaryHref, '#guides')
  for (const section of [{...hero, type: 'richText'}, {...hero, primaryHref: '/custom-guide'}]) {
    assert.equal(systemsHeroAction(section), section)
  }
})
