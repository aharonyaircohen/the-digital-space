import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import ts from 'typescript'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {silenceLevelsCopy} from '../app/(landing)/courses/masa-banishima/_components/silence-levels-copy.ts'

const require = createRequire(import.meta.url)
const base = '../app/(landing)/courses/masa-banishima/'
const read = file => readFileSync(new URL(base + file, import.meta.url), 'utf8')
function load(file, imports) {
  const output = ts.transpileModule(read(file), {compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText
  const mod = {exports:{}}
  new Function('require','module','exports',output)(name => imports[name] ?? require(name),mod,mod.exports)
  return mod.exports
}

test('render-time gate requires staging and every exact Render marker; unknown fails closed', () => {
  let environment = 'staging'
  const gate = load('_components/silence-levels-gate.ts', {'../../../../../staging/environment':{appEnvironment:() => {
    if (environment === 'unknown') throw Error('unknown')
    return environment
  }}}).silenceLevelsEnabled
  const approved = {RENDER:'true',RENDER_SERVICE_ID:'srv-dc3hk5gu01pc73emb7n0',RENDER_EXTERNAL_HOSTNAME:'course-hub-private-preview.onrender.com'}
  const saved = Object.fromEntries(Object.keys(approved).map(key => [key,process.env[key]]))
  try {
    Object.assign(process.env,approved)
    assert.equal(gate(),true)
    for (const mode of ['production','local','unknown']) {environment=mode;assert.equal(gate(),false)}
    environment='staging'
    for (const key of Object.keys(approved)) for (const value of ['', 'wrong']) {
      Object.assign(process.env,approved,{[key]:value});assert.equal(gate(),false,key)
    }
    Object.assign(process.env,approved);assert.equal(gate(),true)
  } finally {
    for (const [key,value] of Object.entries(saved)) {if(value===undefined) delete process.env[key];else process.env[key]=value}
  }
  assert.match(read('page.tsx'),/silenceLevels=\{silenceLevelsEnabled\(\) \? <SilenceLevels\/> : undefined\}/)
})

test('approved copy renders exactly and in order with same-tab article link', () => {
  const Component = load('_components/SilenceLevels.tsx', {'./silence-levels-copy':{silenceLevelsCopy}}).SilenceLevels
  const html = renderToStaticMarkup(createElement(Component))
  assert.ok(html.includes(`<h2 id="silence-levels-title">${silenceLevelsCopy.title}</h2>`))
  assert.ok(html.includes(`<p class="silence-levels-intro">${silenceLevelsCopy.intro}</p>`))
  assert.ok(html.includes('<ol>'+silenceLevelsCopy.levels.map(({label,text})=>`<li><strong>${label}</strong><p>${text}</p></li>`).join('')+'</ol>'))
  assert.ok(html.includes(`<a href="/articles/4622">${silenceLevelsCopy.link.label}</a>`))
  assert.ok(!html.includes('target='))
})

test('JourneyBody retains the optional silence slot alongside task114 approved registration additions', () => {
  const current=read('body.tsx')
  const original=current.replace(',offering,silenceLevels}',',offering}').replace(' silenceLevels?: ReactNode;','').replace('        {silenceLevels}\n\n','')
  assert.equal(createHash('sha256').update(original).digest('hex'),'c18be8424dac3c8f257eb5336f548f8a158ff9848f75e93974f2bc713a52ef41')
  assert.match(current,/<\/section>\s*\{silenceLevels\}\s*<section className="practice"/)
})
