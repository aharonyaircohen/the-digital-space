import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {transformSync} from 'esbuild'
import test from 'node:test'
import {publicSystemArticle} from '../content/public-system-article.ts'
import {publicSystemContent} from '../content/public-system-content.ts'
import {manualDemoPhoto} from '../content/manual-system-media.ts'
import {contentIsVisible, siteSystemContent, systemViewer} from '../content/visibility.ts'
import {metadataForContent} from '../site/seo.ts'

// Exercise the real route with the real projection and builder; only DB/UI are inert.
const source = readFileSync(new URL('../app/(learner)/systems/[slug]/page.tsx', import.meta.url), 'utf8')
const body = source.replace(/^import .*$/gm, '').replaceAll('export default ', '').replaceAll('export ', '')
const code = transformSync(body, {loader:'tsx', format:'cjs', jsx:'transform'}).code
const route = new Function('loadSiteSystem','metadataForContent','notFound','React','PortalFrame','SystemDetail','contentIsVisible','siteSystemContent','systemViewer','publicSystemContent','manualDemoPhoto',code + '; return {generateMetadata, SystemPage}')
const notFound = () => {throw new Error('NOT_FOUND')}
const entry = load => route(load, metadataForContent, notFound, {createElement: (...args) => args}, 'Frame', 'Detail',contentIsVisible,siteSystemContent,systemViewer,publicSystemContent,manualDemoPhoto)
const params = slug => ({params: Promise.resolve({slug})})
const record = {_status:'published', article:'# Existing', title:'Title', description:'Body', image:'/images/social/brand-default.jpg', seo:{title:'SEO', description:'Description'}}
function assertSocial(result) {
  const og = result.openGraph, tw = result.twitter
  assert.equal(og.title, result.title.absolute)
  assert.equal(og.description, result.description)
  assert.equal(tw.title, og.title)
  assert.equal(tw.description, og.description)
  assert.equal(tw.card, 'summary_large_image')
  assert.equal(tw.images[0].url, og.images[0].url)
  assert.equal(og.url, result.alternates.canonical)
  assert.equal(og.type, 'website')
  assert.equal(og.locale, 'he_IL')
  assert.ok(result.description)
}
for (const origin of ['https://gameofcreation.tech', 'https://course-hub-private-preview.onrender.com', 'http://127.0.0.1:8866/']) {
  for (const slug of ['manual-ro-vortex', 'future-system']) test(`system metadata ${origin} ${slug}`, async () => {
    const previous = process.env.SERVER_URL
    process.env.SERVER_URL = origin
    try {
      const api = entry(async requested => {assert.equal(requested, slug); return record})
      const result = await api.generateMetadata(params(slug))
      assert.equal(result.alternates.canonical, new URL('/systems/' + slug, origin).href)
      assertSocial(result)
      if (slug !== 'manual-ro-vortex') {
        assert.equal(result.title.absolute,'SEO')
        assert.equal(result.description,'Description')
      }
      assert.equal((await api.SystemPage(params(slug)))[0], 'Frame')
    } finally {
      if (previous === undefined) delete process.env.SERVER_URL
      else process.env.SERVER_URL = previous
    }
  })
}
test('metadata falls back to document values', async () => {
  const result = await entry(async () => ({_status:'published', article:'# Title',title:'Title',description:'Body'})).generateMetadata(params('another'))
  assert.equal(result.title.absolute,'Title'); assert.equal(result.description,'Body'); assertSocial(result)
})
test('both route entries fail closed for absent, draft, empty and invalid slugs', async () => {
  for (const record of [null, {_status:'draft',article:'# Draft'}, {_status:'published',article:''}, {_status:'published', article:'# Archived', archivedAt:'2026-01-01'}]) {
    for (const fn of Object.values(entry(async () => record))) await assert.rejects(fn(params('missing')), /NOT_FOUND/)
  }
  for (const slug of ['../manual-ro-vortex','x/y','Bad','x?y']) {
    for (const fn of Object.values(entry(async () => assert.fail('invalid slug reached DB')))) await assert.rejects(fn(params(slug)), /NOT_FOUND/)
  }
})

test('real route projects approved copy and matching hero over stale CMS SEO only for the demo', async () => {
  const stale = '# Old title\n\nBuilding-yama-v1.0 - קובצי המקור נשמרים מקומית'
  for (const slug of ['manual-ro-vortex', 'future-system']) {
    const stored = {...record, article:stale, seo:{title:'CMS title',description:'Stale description',image:'/images/social/brand-default.jpg'}}
    const api = entry(async () => stored)
    const page = await api.SystemPage(params(slug)), metadata = await api.generateMetadata(params(slug))
    const props = page[2][1]
    assert.equal(props.article, publicSystemArticle(slug, stale))
    assert.equal(props.slug, slug)
    assertSocial(metadata)
    if (slug === 'manual-ro-vortex') {
      assert.doesNotMatch(props.article, /Building-yama|קובצי המקור/)
      assert.equal(new URL(metadata.openGraph.images[0].url).pathname, manualDemoPhoto.src)
      assert.equal(props.hero.src, manualDemoPhoto.src)
      assert.equal(metadata.openGraph.images[0].width, manualDemoPhoto.width)
      assert.equal(metadata.openGraph.images[0].height, manualDemoPhoto.height)
      assert.match(metadata.description, /מערכת הדגמה/)
      assert.match(metadata.description, /כהדגמה של רעיון ולא כמוצר מאושר/)
      assert.notEqual(metadata.description, 'Stale description')
    } else {
      assert.equal(props.article, stale)
      assert.equal(props.hero, undefined)
      assert.equal(metadata.description, 'Stale description')
      assert.equal(new URL(metadata.openGraph.images[0].url).pathname, '/images/social/brand-default.jpg')
    }
  }
})
test('canonical projection cannot create access to missing, empty, draft or archived demo records', async () => {
  for (const record of [null, {_status:'published',article:''}, {_status:'draft',article:'# Draft'}, {_status:'published',article:'# Archived',archivedAt:'2026-01-01'}]) {
    for (const fn of Object.values(entry(async () => record))) await assert.rejects(fn(params('manual-ro-vortex')), /NOT_FOUND/)
  }
})

const offeringSource = readFileSync(new URL('../site/seo-content.ts', import.meta.url), 'utf8')
const offeringCode = transformSync(offeringSource.replace(/^import .*$/gm, '').replaceAll('export ', ''), {loader:'ts', format:'cjs'}).code
const offeringAdapter = new Function('cache', 'publicOffering', 'metadataForContent', offeringCode + '; return {offeringMetadata, loadPublicOffering}')

test('public course and stage adapters use approved landing fields and complete social metadata', async () => {
  const data = {
    course: {title:'Course title', landing:{heroTitle:'Visible hero',lead:'Approved public lead',seoTitle:'SEO title',seoDescription:'Approved SEO description'}},
    heroUrl:'/images/social/brand-default.jpg',
    payload:{privateParticipant:'DO_NOT_EXPOSE'}, consent:{answers:'DO_NOT_EXPOSE'},
  }
  const {offeringMetadata} = offeringAdapter(fn => fn, async slug => {assert.equal(slug,'public-course'); return data}, metadataForContent)
  const landing = await offeringMetadata('public-course')
  assertSocial(landing)
  assert.equal(landing.title.absolute, 'SEO title')
  assert.equal(landing.description, 'Approved SEO description')
  for (const stage of ['consent','interest','screening','screening/stop','welcome']) {
    const result = await offeringMetadata('public-course',stage)
    assertSocial(result)
    assert.match(result.title.absolute, /Course title/)
    assert.equal(result.description, 'Approved public lead')
    assert.deepEqual(result.robots,{index:false,follow:false})
    assert.equal(new URL(result.alternates.canonical).pathname, '/courses/public-course/' + stage)
    assert.doesNotMatch(JSON.stringify(result), /DO_NOT_EXPOSE/)
  }
})
test('missing public course metadata fails closed with complete generic noindex tags', async () => {
  const {offeringMetadata} = offeringAdapter(fn => fn, async () => null, metadataForContent)
  for (const stage of [undefined,'consent','screening','screening/stop','welcome']) {
    const result = await offeringMetadata('missing',stage)
    assertSocial(result)
    assert.deepEqual(result.robots,{index:false,follow:false})
  }
})
