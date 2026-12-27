import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {Window} from 'happy-dom'
import {manualDemoPhoto} from '../content/manual-system-media.ts'
import {approvedHomePage} from '../site/home.ts'
import {homeSeed} from '../site/seed.ts'
import renderHome from './fixtures/systems-card-render.mjs'

test('homepage restores approved domain photos without changing stored CMS records', () => {
  for (const image of [null, undefined, 'https://images.unsplash.com/old']) {
    const page = structuredClone(homeSeed)
    Object.assign(page.sections.find(s => s.anchor === 'explore').entries.find(e => e.icon === 'system'),
      {image, imageAlt: 'Old alt', imageCredit: 'Old stock credit'})
    const before = structuredClone(page)
    const result = approvedHomePage(page)
    const entries = result.sections.find(s => s.anchor === 'explore').entries
    assert.equal(entries.length, 3)
    const system = entries.find(entry => entry.icon === 'system')
    assert.equal(system.image, manualDemoPhoto.src)
    assert.equal(system.imageAlt, manualDemoPhoto.alt)
    assert.equal(system.imageCredit, null)
    assert.deepEqual(page, before)
    assert.deepEqual(approvedHomePage(result), result)
  }
})

test('real homepage renders full domain photos and actions', async () => {
  const w = new Window()
  try {
    w.document.body.innerHTML = await renderHome()
    assert.equal(w.document.querySelectorAll('#explore .site-card').length, 3)
    assert.equal(w.document.querySelectorAll('#explore img').length, 3)
    assert.equal(w.document.querySelectorAll('#explore a').length, 3)
    assert.equal(w.document.querySelector('[data-domain=system] img').getAttribute('src'), manualDemoPhoto.src)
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
