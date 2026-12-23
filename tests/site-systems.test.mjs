import test from 'node:test'
import assert from 'node:assert/strict'
import {buildSystemsPage, seedSystemsPage, systemsHeroAction} from '../site/systems.ts'
import {homeSeed, catalogSeed, systemSeeds} from '../site/seed.ts'
import {manualDemoPhoto} from '../content/manual-system-media.ts'
import {approvedPublicCopy} from '../site/approved-public-copy.ts'
import {approvedSitePage} from '../site/page-copy.ts'
import {validPublicImage, hasForbiddenCopy} from '../site/validation.ts'

test('systems has the approved CMS hero and image guide without the removed bottom block', () => {
  const page = buildSystemsPage(homeSeed, catalogSeed, systemSeeds[0].title)
  assert.equal(page.path, '/systems')
  assert.equal(page.sections[0].primaryHref, '/systems/manual-ro-vortex')
  assert.deepEqual(page.sections.map(s => s.type), ['hero', 'cards'])
  assert.equal(page.sections[1].entries[0].href, '/systems/manual-ro-vortex')
  assert.equal(page.sections[1].entries[0].title, systemSeeds[0].title)
  assert.equal(page.sections.some(section => section.anchor === 'explore'), false)
  assert.equal(validPublicImage(page.sections[1].entries[0].image), true)
  assert.equal(page.sections[1].entries[0].image, manualDemoPhoto.src)
  assert.equal(page.sections[1].entries[0].imageAlt, manualDemoPhoto.alt)
  assert.equal(page.sections[1].entries[0].imageCredit, null)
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

test('systems public read repairs persisted guide media without changing CMS state or unrelated cards', () => {
  for (const image of [undefined, null, '', 'https://images.unsplash.com/photo-1505142468610-359e7d316be0?auto=format&fit=crop&w=1200&q=85', '/images/editor-photo.jpg']) {
    const page = buildSystemsPage(homeSeed, catalogSeed, systemSeeds[0].title)
    const guides = page.sections.find(s => s.anchor === 'guides')
    const guide = guides.entries[0]
    Object.assign(guide, {image, imageAlt: homeSeed.sections[1].entries[1].imageAlt, imageCredit: 'Shifaaz shamoon / Unsplash'})
    guides.entries.unshift({...guide, href: '/systems/other', icon: 'water'})
    page.sections.push({...guides, anchor: 'other'})
    const before = structuredClone(page)
    const result = approvedSitePage('/systems', page)
    const entries = result.sections.find(s => s.anchor === 'guides').entries
    assert.deepEqual(entries[1], {...guide, image: manualDemoPhoto.src, imageAlt: manualDemoPhoto.alt, imageCredit: null})
    assert.deepEqual(entries[0], {...guides.entries[0], body: approvedPublicCopy.systems.card})
    assert.equal(entries[0].image, image)
    assert.deepEqual(result.sections[0], page.sections[0])
    assert.deepEqual(result.sections.at(-1), page.sections.at(-1))
    assert.deepEqual(page, before)
    assert.deepEqual(approvedSitePage('/systems', result), result)
    assert.equal(approvedSitePage('/unrelated', page), page)
  }
})
