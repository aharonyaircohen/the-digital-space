import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {buildSync} from 'esbuild'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {systemViewModel} from '../content/manual-system.ts'

const require = createRequire(import.meta.url)
const bundled = buildSync({stdin:{contents:"export {SystemDetail} from './site/system-detail'; export {componentIcon, TechnicalIcon} from './site/system-component-icons'",resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'node',format:'cjs',jsx:'automatic',write:false,external:['react','react/jsx-runtime']}).outputFiles[0].text
const mod = {exports:{}}
new Function('require','module','exports',bundled)(require,mod,mod.exports)
const {SystemDetail, componentIcon, TechnicalIcon} = mod.exports
const article = JSON.parse(readFileSync(new URL('../content/manual-ro-vortex.json',import.meta.url))).markdown
const render = (slug, extra={}) => renderToStaticMarkup(React.createElement(SystemDetail,{article,slug,title:'',...extra}))

test('approved demo badge and exact disclaimer appear only on the demo guide', () => {
  const html = render('manual-ro-vortex')
  assert.equal((html.match(/כהדגמה של רעיון ולא כמוצר מאושר/g)||[]).length,2)
  assert.equal((html.match(/class="system-type" data-demo-disclaimer="true">מערכת הדגמה/g)||[]).length,1)
  assert.match(html,/מערכת ידנית<\/span>/)
  assert.doesNotMatch(render('future-system'),/data-demo-disclaimer/)
  assert.doesNotMatch(render('manual-ro-vortex',{article:'# Generic\n\nOriginal text.'}),/data-demo-disclaimer/)
})
test('order specifications explicitly isolate full English strings left to right', () => {
  const html = render('manual-ro-vortex')
  for(const text of ['A 14mm (XY-1020)','ID 10mm x OD 12mm','Plug Type: White EU','5L','MS3000','BW','EU']) {
    assert.ok(html.includes(`<bdi dir="ltr">${text}</bdi>`),text)
  }
})
test('all seven component icons follow semantic identity, with distinct geometry and safe fallback', () => {
  const components = systemViewModel(article).components
  const expected = ['vessel','stirrer','tubing','generator','diffuser','gasket','charging']
  assert.deepEqual(components.map(c=>componentIcon(c.name)),expected)
  assert.deepEqual([...components].reverse().map(c=>componentIcon(c.name)),[...expected].reverse())
  const icons=expected.map(icon=>renderToStaticMarkup(React.createElement(TechnicalIcon,{icon})))
  assert.equal(new Set(icons.map(svg=>svg.match(/ d="([^"]+)"/)[1])).size,7)
  for(const name of ['Unknown','constructor','toString','__proto__']) assert.equal(componentIcon(name),'generic')
  assert.match(render('manual-ro-vortex',{images:{[components[0].id]:'/verified.png'}}),/<img[^>]+src="\/verified.png"/)
})
