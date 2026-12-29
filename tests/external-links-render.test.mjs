import test from 'node:test'
import assert from 'node:assert/strict'
import {Window} from 'happy-dom'
import {linkFixture} from './external-links-bundle.mjs'
import {systemViewModel} from '../content/manual-system.ts'
import {readFileSync} from 'node:fs'
const fixture = await linkFixture()
const window = new Window()
function check(html) {
  window.document.body.innerHTML = html
  const anchors = [...window.document.querySelectorAll('a[href]')]
  for (const a of anchors) {
    const url = new URL(a.getAttribute('href'), 'https://fixture.example.invalid')
    const external = /^https?:$/.test(url.protocol) && !['https://fixture.example.invalid','https://gameofcreation.tech','http://gameofcreation.tech'].includes(url.origin)
    assert.equal(a.target, external ? '_blank' : '', a.outerHTML)
    if (external) for (const token of ['noopener','noreferrer']) assert.ok(a.relList.contains(token),a.outerHTML)
    assert.equal(a.relList.contains('opener'),false)
  }
  return anchors
}
test('actual MUI/Next adapters force policy after caller props and retain ARIA, rel and download', () => {
  for (const href of fixture.hrefs) {
    const anchors = check(fixture.renderAdapters(href))
    assert.equal(anchors.length,3)
    assert.equal(anchors[0].getAttribute('aria-label'),'fixture')
    assert.equal(anchors[0].title,'fixture')
    assert.ok(anchors[0].relList.contains('nofollow'))
    assert.equal(anchors[1].getAttribute('download'),'fixture.pdf')
    assert.ok(anchors[1].relList.contains('author'))
  }
})
test('actual Lexical links/autolinks enforce lesson safety and retain unresolved document text', () => {
  const anchors = check(fixture.renderRichBody())
  assert.equal(anchors.length, (fixture.hrefs.length - 2) * 4)
  assert.equal(anchors.filter(a => a.getAttribute('href') === 'https://youtube.com/watch?v=fixture').length,4)
  assert.equal(window.document.querySelectorAll('a:not([href])').length,0)
  assert.equal(anchors.filter(a => a.textContent === 'internal document').length,0)
  assert.equal(window.document.body.textContent.split('internal document').length - 1,2)
  assert.equal(anchors.some(a => /^(mailto|tel):/.test(a.getAttribute('href'))),false)
  assert.ok(window.document.querySelector('.text-emphasis'))
  assert.match(window.document.body.textContent,/link:https:\/\/youtube.com\/watch/)
})
test('manual-ro-vortex actual component headings, inline vendor and video links are secure', () => {
  const anchors = check(fixture.renderManual())
  const manual = JSON.parse(readFileSync('content/manual-ro-vortex.json','utf8')).markdown
  const vm = systemViewModel(manual)
  assert.ok(anchors.length >= 9)
  for (const component of vm.components) assert.ok(anchors.some(a => a.getAttribute('href') === component.href), component.href)
  assert.equal(window.document.querySelectorAll('h3 a').length,vm.components.length)
})
test('real menu, section cards, footer, catalog and lesson fixture obey the same initial markup policy', () => {
  const anchors = check(fixture.renderFixture())
  assert.ok(anchors.length > 40)
  assert.ok(window.document.querySelector('.brand-social a[target="_blank"]'))
  assert.ok(window.document.querySelector('.site-actions a[target="_blank"]'))
})
test('actual generic course landing secures WhatsApp and classifies dynamic CTA', async () => {
  for (const href of ['https://outside.example.invalid/checkout', '/inside']) {
    const anchors = check(await fixture.renderGenericLanding(href))
    assert.equal(anchors.length,2)
    assert.equal(anchors[1].getAttribute('href'),'https://wa.me/123456789')
    assert.equal(anchors[1].target,'_blank')
  }
})
test.after(() => window.happyDOM.abort())
