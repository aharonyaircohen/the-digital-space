import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'
import test from 'node:test'
import {contentIsVisible, siteSystemContent, systemViewer} from '../content/visibility.ts'

// Exercise the real route loader, metadata and page entry with inert DB/UI owners.
const source = readFileSync(new URL('../app/(learner)/systems/[slug]/page.tsx', import.meta.url), 'utf8')
const body = source.replace(/^import .*$/gm, '').replaceAll('export default ', '').replaceAll('export ', '')
const code = transformSync(body, {loader:'tsx', format:'cjs', jsx:'transform'}).code
const route = new Function('loadSiteSystem','siteOrigin','notFound','React','PortalFrame','SystemDetail','contentIsVisible','siteSystemContent','systemViewer',code + '; return {generateMetadata, SystemPage}')
const notFound = () => {throw new Error('NOT_FOUND')}
const entry = (load, origin = 'https://example.invalid') => route(load, () => origin, notFound, {createElement: (...args) => args}, 'Frame', 'Detail',contentIsVisible,siteSystemContent,systemViewer)
const params = slug => ({params: Promise.resolve({slug})})
for (const origin of ['https://gameofcreation.tech', 'https://course-hub-private-preview.onrender.com', 'http://127.0.0.1:8866/']) {
  for (const slug of ['manual-ro-vortex', 'future-system']) test(`system metadata ${origin} ${slug}`, async () => {
    const api = entry(async requested => {
      assert.equal(requested, slug)
      return {_status:'published', article:'# Existing', title:'Title', description:'Body', seo:{title:'SEO', description:'Description'}}
    }, origin)
    const result = await api.generateMetadata(params(slug))
    assert.equal(result.alternates.canonical, new URL('/systems/' + slug, origin).href)
    assert.equal(result.title,'SEO')
    assert.equal(result.description,'Description')
    assert.equal((await api.SystemPage(params(slug)))[0], 'Frame')
  })
}
test('metadata falls back to document values', async () => {
  const result = await entry(async () => ({_status:'published', article:'# Title',title:'Title',description:'Body'})).generateMetadata(params('another'))
  assert.equal(result.title,'Title'); assert.equal(result.description,'Body')
})
test('both route entries fail closed for absent, draft, empty and invalid slugs', async () => {
  for (const record of [null, {_status:'draft',article:'# Draft'}, {_status:'published',article:''}, {_status:'published', article:'# Archived', archivedAt:'2026-01-01'}]) {
    for (const fn of Object.values(entry(async () => record))) await assert.rejects(fn(params('missing')), /NOT_FOUND/)
  }
  for (const slug of ['../manual-ro-vortex','x/y','Bad','x?y']) {
    for (const fn of Object.values(entry(async () => assert.fail('invalid slug reached DB')))) await assert.rejects(fn(params(slug)), /NOT_FOUND/)
  }
})
