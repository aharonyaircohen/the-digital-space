import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {shortLandingEnabled} from '../app/(landing)/courses/masa-banishima/_components/short-landing-gate.ts'
const require = createRequire(import.meta.url)
const root = new URL('../', import.meta.url)
export function sourceQuotes() {
  const source = readFileSync(new URL('content/masa-testimonials/source.md', root))
  // Git blob identity proves the committed source is byte-exact, including spaces/newlines.
  assert.equal(createHash('sha1').update(Buffer.from(`blob ${source.length}\0`)).update(source).digest('hex'), 'dc687182a646b6f805bf08b0dace737f1b2404e9')
  return source.toString().split('\n## ').slice(1).map(part => {
    const split = part.indexOf('\n')
    const body = part.slice(split + 1).replace(/!\[[^\]]*\]\([^)]*\)\n/g, '').replace(/^\n+|\n+$/g, '').split('\n\nלעדויות')[0].replace(/\n+$/g, '')
    return {name: part.slice(0, split), text: body.split('\n').map(line => line.replace(/  $/, '')).join('\n')}
  })
}
test('single flag defaults off and cannot enable production or unknown Render host', () => {
  for (const env of [{}, {MASA_SHORT_LANDING_ENABLED:'false'}, {APP_ENV:'production',MASA_SHORT_LANDING_ENABLED:'true'}, {APP_ENV:'invalid',MASA_SHORT_LANDING_ENABLED:'true'}, {RENDER:'true',MASA_SHORT_LANDING_ENABLED:'true'}, {APP_ENV:'staging',RENDER:'true',MASA_SHORT_LANDING_ENABLED:'true',RENDER_EXTERNAL_HOSTNAME:'tdspace.onrender.com'}]) assert.equal(shortLandingEnabled(env), false)
  assert.equal(shortLandingEnabled({APP_ENV:'local',MASA_SHORT_LANDING_ENABLED:'true'}), true)
  assert.equal(shortLandingEnabled({APP_ENV:'staging',MASA_SHORT_LANDING_ENABLED:'true',RENDER:'true',RENDER_SERVICE_ID:'srv-dc3hk5gu01pc73emb7n0',RENDER_EXTERNAL_HOSTNAME:'course-hub-private-preview.onrender.com'}), true)
})
test('all rendered testimonial names, quotes and line breaks equal the byte-exact approved source', async () => {
  const esbuild = require('esbuild')
  const result = await esbuild.build({stdin:{contents:`export {Testimonials} from './app/(landing)/courses/masa-banishima/_components/Testimonials'`,resolveDir:new URL('../',import.meta.url).pathname,loader:'tsx'},bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic',plugins:[{name:'css',setup(b){b.onLoad({filter:/\.module\.css$/},()=>({contents:'export default {}',loader:'js'}))}}]})
  const mod={exports:{}}
  new Function('module','exports','require',result.outputFiles[0].text)(mod,mod.exports,require)
  const {renderToStaticMarkup}=await import('react-dom/server')
  const {createElement}=await import('react')
  const {Window}=await import('happy-dom')
  const window=new Window()
  window.document.body.innerHTML=renderToStaticMarkup(createElement(mod.exports.Testimonials))
  const actual=[...window.document.querySelectorAll('figure')].map(el=>({name:el.querySelector('figcaption span').textContent,text:el.querySelector('blockquote').textContent}))
  assert.deepEqual(actual,sourceQuotes())
  assert.equal(window.document.querySelectorAll('img').length,3)
  assert.equal(actual.length,6)
  await window.happyDOM.close()
})
test('private image route gates every request, rejects unknown paths, returns no-store originals', async () => {
  const {GET}=await import('../app/(landing)/courses/masa-banishima/testimonials/[image]/route.ts')
  const old=process.env.MASA_SHORT_LANDING_ENABLED
  try {
    process.env.MASA_SHORT_LANDING_ENABLED='false'
    assert.equal((await GET(new Request('http://localhost'),{params:Promise.resolve({image:'tali.jpg'})})).status,404)
    process.env.MASA_SHORT_LANDING_ENABLED='true'
    assert.equal((await GET(new Request('http://localhost'),{params:Promise.resolve({image:'../source.md'})})).status,404)
    const response=await GET(new Request('http://localhost'),{params:Promise.resolve({image:'tali.jpg'})})
    assert.equal(response.status,200)
    assert.equal(response.headers.get('cache-control'),'private, no-store')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),readFileSync(new URL('content/masa-testimonials/images/tali.jpg',root)))
  } finally {if(old===undefined)delete process.env.MASA_SHORT_LANDING_ENABLED;else process.env.MASA_SHORT_LANDING_ENABLED=old}
})


test('Next optimizer rejects protected originals before cache access while other local images remain allowed', () => {
  const config = readFileSync(new URL('next.config.mjs', root), 'utf8')
  const pathname = /images: \{localPatterns: \[\{pathname: '([^']+)'/.exec(config)?.[1]
  assert.ok(pathname)
  const {hasLocalMatch} = require('next/dist/shared/lib/match-local-pattern')
  for (const image of ['tali.jpg', 'pnina.png', 'yardena.png']) {
    assert.equal(hasLocalMatch([{pathname}], '/courses/masa-banishima/testimonials/' + image), false)
    assert.equal(hasLocalMatch([{pathname}], '/courses/masa-banishima/testimonials/' + image + '?cache=1'), false)
  }
  for (const url of ['/courses/masa-banishima/hero.webp', '/images/example.png', '/api/media/file/example.jpg']) assert.equal(hasLocalMatch([{pathname}], url), true)
})
