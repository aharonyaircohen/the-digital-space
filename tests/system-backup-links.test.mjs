import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {buildSync} from 'esbuild'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {Window} from 'happy-dom'
import {systemViewModel, safeComponentSources} from '../content/manual-system.ts'
import {systemComponentSources} from '../content/system-component-sources.ts'

const data = JSON.parse(readFileSync(new URL('../content/manual-ro-vortex.json', import.meta.url)))
const url = id => `https://he.aliexpress.com/item/${id}.html`
const expected = [
  ['1005009149590439','1005012873385420','חנות חדשה, לבדוק דירוג לפני הזמנה'],
  ['1005012750788367','1005012751172333','MS3000-BW, תקע EU'],
  ['1005008734356834','1005005748983426','Clear, 1 Meter, ID 8mm x OD 10mm'],
  ['1005007129323527',null,'נמכר בחנות אחת ב-AliExpress'],
  ['1005009505684746','1005012201988960','מגיע עם צינור 60 ס"מ'],
  ['1005003985527386','1005013761311915','לבחור 12mm (Bore 9mm)'],
  ['1005013144629968','1005011771576299','White EU, לוודא בתמונות לפני הזמנה'],
]
const bundle = buildSync({stdin:{contents:"export {SystemDetail} from './site/system-detail'; export {systemComponentSources} from './content/system-component-sources'",resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'node',format:'cjs',jsx:'automatic',write:false,external:['react','react/jsx-runtime']}).outputFiles[0].text
const mod = {exports:{}}
new Function('require','module','exports',bundle)(createRequire(import.meta.url),mod,mod.exports)
function documentFor(slug = 'manual-ro-vortex', article = data.markdown) {
  const window = new Window()
  window.document.body.innerHTML = renderToStaticMarkup(React.createElement(mod.exports.SystemDetail,{article,slug,title:''}))
  return window.document
}

test('seven products have exact approved main/backup destinations, notes and explicit uniqueness', () => {
  const model = systemViewModel(data.markdown, systemComponentSources('manual-ro-vortex'))
  assert.equal(model.components.length, 7)
  assert.equal(Object.keys(data.componentSources).length, 7)
  expected.forEach(([main,backup,note], index) => {
    const component = model.components[index]
    assert.equal(component.href,url(main))
    if (backup) {
      assert.deepEqual(component.backup,{url:url(backup),note})
      assert.equal(component.isUnique,undefined)
    } else {
      assert.equal(component.backup,undefined)
      assert.equal(component.isUnique,true)
      assert.equal(component.uniqueNote,note)
      assert.match(component.source,/BlueVida 8th Gen/)
    }
  })
  assert.match(model.components[2].source,/ID 8mm x OD 10mm/)
  assert.match(model.components[5].source,/A 12mm \(XY-1016\)/)
  assert.match(model.components[6].source,/6-in-1/)
  // Compose the superseded ID so even the regression test has no literal reference.
  assert.ok(!JSON.stringify(data).includes(['100500','6368997947'].join('')))
})

test('each rendered card owns its backup or unique row; every external anchor is isolated', () => {
  const document = documentFor()
  const cards = [...document.querySelectorAll('.system-component')]
  assert.equal(cards.length,7)
  expected.forEach(([main,backup,note], index) => {
    const card = cards[index]
    assert.equal(card.querySelector('h3 a').getAttribute('href'),url(main))
    const row = card.querySelector('[data-component-sources]')
    assert.ok(row)
    assert.ok(row.textContent.includes(note))
    if (backup) {
      assert.equal(row.querySelector('a').getAttribute('href'),url(backup))
      assert.ok(row.querySelector('a').textContent.includes('גיבוי (חנות אחרת)'))
      assert.equal(row.querySelector('.system-unique'),null)
    } else {
      assert.equal(row.querySelector('a'),null)
      assert.equal(row.querySelector('.system-unique').textContent,'ייחודי')
      assert.equal(row.textContent,'גיבוי: ייחודי (נמכר בחנות אחת ב-AliExpress)')
    }
  })
  const links = [...document.querySelectorAll('.system-detail a')]
  assert.equal(links.length,18)
  for (const link of links) {
    assert.equal(link.getAttribute('target'),'_blank')
    assert.equal(link.getAttribute('rel'),'noopener noreferrer')
  }
  const generic = documentFor('future','# Future\n\n[Reference](https://example.test)')
  assert.equal(generic.querySelector('a').getAttribute('target'),'_blank')
  assert.equal(generic.querySelector('a').getAttribute('rel'),'noopener noreferrer')
})

test('metadata is optional, keyed by primary URL and reusable for future guides', () => {
  assert.equal(documentFor('future').querySelector('[data-component-sources]'),null)
  assert.equal(systemViewModel(data.markdown).components[0].isUnique,undefined)
  for (const slug of ['future','constructor','toString','__proto__']) assert.deepEqual(systemComponentSources(slug),{})
  const custom = {[url(expected[0][0])]:{backup:{url:'https://example.test/alternative',label:'Alternative',note:'Future system'}}}
  const components = systemViewModel(data.markdown,custom).components
  assert.deepEqual(components[0].backup,custom[components[0].href].backup)
  assert.equal(components[1].backup,undefined)
  const reordered = data.markdown.replace(/1\. (\[מיכל אגירה[^\n]+)\n2\. (\[ורטקס מגנטי[^\n]+)/,'1. $2\n2. $1')
  assert.deepEqual(systemViewModel(reordered,custom).components[1].backup,components[0].backup)
  const changed = data.markdown.replace(url(expected[0][0]),'https://example.test/new-product')
  assert.equal(systemViewModel(changed,custom).components[0].backup,undefined)
})

test('unsafe optional backup URLs fail closed and missing metadata never implies uniqueness', () => {
  for (const url of ['javascript:alert(1)','data:text/html,test','http://example.test','//example.test','/relative','https://user:pass@example.test','not a URL']) {
    assert.deepEqual(safeComponentSources({backup:{url},isUnique:true}),{})
    const model = systemViewModel(data.markdown,{[`https://he.aliexpress.com/item/${expected[0][0]}.html`]:{backup:{url}}})
    assert.equal(model.components[0].backup,undefined)
  }
  for (const value of [undefined,{}, {isUnique:false}, {uniqueNote:'Unknown'}]) assert.deepEqual(safeComponentSources(value),{})
  assert.deepEqual(safeComponentSources({isUnique:true,uniqueNote:'Single store'}),{isUnique:true,uniqueNote:'Single store'})
  assert.deepEqual(safeComponentSources({backup:{url:'https://example.test'},isUnique:true}),{backup:{url:'https://example.test'}})
})


test('manual inline links classify external, canonical, local, anchor, mail and phone destinations', () => {
  const hrefs = ['https://outside.example.invalid/product', 'https://gameofcreation.tech/product', '/inside', '#anchor', 'mailto:hi@example.invalid', 'tel:+123']
  const document = documentFor('future', '# Future\n\n' + hrefs.map((href, i) => `[Link ${i}](${href})`).join(' '))
  const links = [...document.querySelectorAll('a')]
  assert.equal(links.length, hrefs.length)
  links.forEach((link, index) => {
    assert.equal(link.getAttribute('href'), hrefs[index])
    assert.equal(link.getAttribute('target'), index === 0 ? '_blank' : null)
    assert.equal(link.getAttribute('rel'), index === 0 ? 'noopener noreferrer' : null)
  })
})

test('backup destinations use the public policy while preserving approved metadata', () => {
  const sources = mod.exports.systemComponentSources('manual-ro-vortex')
  const primary = url(expected[0][0])
  const original = sources[primary]
  try {
    for (const href of ['https://outside.example.invalid/backup', 'https://gameofcreation.tech/backup']) {
      sources[primary] = {backup: {url: href, label: 'Fixture backup'}}
      const link = documentFor().querySelector('[data-component-sources] a')
      assert.equal(link.getAttribute('href'), href)
      const external = href.includes('outside.example.invalid')
      assert.equal(link.getAttribute('target'), external ? '_blank' : null)
      assert.equal(link.getAttribute('rel'), external ? 'noopener noreferrer' : null)
    }
  } finally { sources[primary] = original }
})
