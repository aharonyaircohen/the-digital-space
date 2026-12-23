import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {Window} from 'happy-dom'
import {manualDemoPhoto} from '../content/manual-system-media.ts'
import {approvedHomePage, buildSiteHome} from '../site/home.ts'
import {homeSeed, catalogSeed} from '../site/seed.ts'
import renderHome from './fixtures/systems-card-render.mjs'

test('Systems photo projection repairs absent or stale CMS imagery without altering siblings or approved copy', () => {
  for (const image of [null, undefined, 'https://images.unsplash.com/old']) {
    const page = buildSiteHome(homeSeed, catalogSeed)
    const section = page.sections.find(s => s.anchor === 'explore')
    const system = section.entries.find(e => e.icon === 'system')
    Object.assign(system, {image, imageAlt: 'Old alt', imageCredit: 'Old stock credit'})
    const before = structuredClone(page)
    const result = approvedHomePage(page)
    const entries = result.sections.find(s => s.anchor === 'explore').entries
    assert.deepEqual(entries.filter(e => e.icon !== 'system'), section.entries.filter(e => e.icon !== 'system'))
    assert.deepEqual(entries.find(e => e.icon === 'system'), {...system, image: manualDemoPhoto.src, imageAlt: manualDemoPhoto.alt, imageCredit: null})
    assert.deepEqual(page, before)
    assert.deepEqual(approvedHomePage(result), result)
  }
})

test('real homepage renders the demo src and existing alt through image deduplication and shared cards', async () => {
  const w = new Window()
  try {
    w.document.body.innerHTML = await renderHome()
    const cards = w.document.querySelectorAll('#explore .site-card')
    assert.equal(cards.length, 3)
    for (const card of cards) assert.equal(card.querySelectorAll('.site-card-photo img').length, 1)
    const card = w.document.querySelector('#explore [data-domain="system"]')
    const image = card.querySelector('.site-card-photo img')
    assert.equal(image.getAttribute('src'), '/images/systems/manual-ro-vortex-hero-v3.jpg')
    assert.equal(image.getAttribute('alt'), manualDemoPhoto.alt)
    assert.equal(image.getAttribute('width'), '1024')
    assert.equal(image.getAttribute('height'), '1024')
    assert.equal(image.getAttribute('loading'), 'lazy')
    assert.ok(image.classList.contains('site-card-photo-real'))
    assert.equal(card.querySelector('.site-card-photo small'), null)
    assert.equal(card.querySelector('a').getAttribute('href'), '/systems')
    for (const sibling of [...cards].slice(0, 2)) assert.equal(sibling.querySelector('img').classList.contains('site-card-photo-real'), false)
  } finally {w.happyDOM.abort()}
})

test('shared CSS renders the real Systems photo as full-bleed cover without filters or transforms', () => {
  const css = readFileSync(new URL('../site/site.css', import.meta.url), 'utf8')
  const rule = css.match(/\.site-card-photo img\.site-card-photo-real\{([^}]+)\}/)
  assert.ok(rule, 'expected .site-card-photo img.site-card-photo-real rule')
  assert.deepEqual(rule[1].split(';').filter(Boolean), ['object-fit:cover', 'object-position:center', 'filter:none', 'transform:none'])
  assert.ok(css.indexOf('.site-card:hover img{transform:scale(1.035)}') < css.indexOf(rule[0]), 'full-bleed rule wins over hover zoom')
  assert.doesNotMatch(css, /site-card-photo-contained/)
})

test('real systems guide renders the shared full-bleed demo photo even from legacy persisted CMS media', async () => {
  for (const legacyImage of [false, true]) {
    const w = new Window()
    try {
      w.document.body.innerHTML = await renderHome('/systems', {legacyImage})
      const card = w.document.querySelector('#guides .site-card')
      const image = card.querySelector('.site-card-photo img')
      assert.equal(image.getAttribute('src'), manualDemoPhoto.src)
      assert.equal(image.getAttribute('alt'), manualDemoPhoto.alt)
      assert.equal(image.getAttribute('width'), String(manualDemoPhoto.width))
      assert.equal(image.getAttribute('height'), String(manualDemoPhoto.height))
      assert.equal(image.getAttribute('class'), 'site-card-photo-real')
      assert.equal(card.querySelectorAll('img').length, 1)
      assert.equal(card.querySelector('.site-card-photo small'), null)
      assert.equal(card.querySelector('a').getAttribute('href'), '/systems/manual-ro-vortex')
    } finally {w.happyDOM.abort()}
  }
})
