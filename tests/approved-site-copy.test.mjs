import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {Window} from 'happy-dom'
import ts from 'typescript'
import {approvedSitePage} from '../site/page-copy.ts'
import {approvedPublicCopy} from '../site/approved-public-copy.ts'
import {homeCopy, aboutCopy} from '../site/home-about-copy.ts'
import {buildSiteHome, courseOverviewPath, homeHeroForViewer} from '../site/home.ts'
import {buildSystemsPage, systemsHeroAction} from '../site/systems.ts'
import {homeSeed, waterSeed, catalogSeed, catalogMetadataSeed} from '../site/seed.ts'
import {readCatalogEntries} from '../site/catalog.ts'
import {waterRequestLabel} from '../site/water-request.ts'
import {uniqueHomeImages} from '../site/home-images.ts'
import {publicLinkProps} from '../site/link-policy.ts'
import approval from '../ops/qa/approved-site-copy.cjs'

const require = createRequire(import.meta.url)
const expected = approval.expectedCopy(new URL('..', import.meta.url).pathname)
function compile(file, dependencies) {
  const output = ts.transpileModule(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX},
  }).outputText
  const mod = {exports: {}}
  new Function('require', 'module', 'exports', output)(name => dependencies[name] ?? require(name), mod, mod.exports)
  return mod.exports
}
const pages = {
  '/': buildSiteHome(homeSeed, catalogSeed), '/water': waterSeed, '/courses': catalogSeed,
  '/systems': buildSystemsPage(homeSeed, catalogSeed, 'Existing guide'),
  [courseOverviewPath]: {...homeSeed, path: courseOverviewPath, sections: homeSeed.sections.filter(s => ['method', 'how', 'results', 'questions'].includes(s.anchor))},
}
function oldPage(path) {
  const page = structuredClone(pages[path])
  for (const section of page.sections) {
    if (section.type === 'hero') section.body = 'Previous CMS hero'
    if (['explore', 'catalog', 'water-story', 'water-updates', 'method'].includes(section.anchor)) section.eyebrow = 'Previous CMS eyebrow'
    if (['explore', 'catalog', 'water-story'].includes(section.anchor)) section.body = 'Previous CMS intro'
    if (['water-story', 'water-updates', 'method'].includes(section.anchor)) section.title = 'Previous CMS title'
    section.entries?.forEach(entry => {entry.body = 'Previous CMS card'})
  }
  if (path === '/') {
    page.sections[0].note = 'Previous CMS caption'
    page.sections[1].primaryLabel = 'Previous duplicate CTA'
    page.sections[1].primaryHref = '/courses'
  }
  if (path === '/systems') page.sections.push({type: 'richText', anchor: 'explore', title: 'Previous bottom block'})
  return page
}

test('all approved literals match independent approval and use plain hyphens', () => {
  assert.equal(homeCopy.hero.title, expected.home.title)
  assert.equal(homeCopy.hero.body, expected.home.body)
  assert.deepEqual(homeCopy.explore.entries.map(entry => entry.body), expected.home.domains)
  assert.deepEqual([homeCopy.catalog.breath, homeCopy.catalog.water], expected.home.courses)
  assert.equal(homeCopy.catalog.body, expected.home.catalog)
  assert.equal(approvedPublicCopy.water.title, expected.water.title)
  assert.equal(approvedPublicCopy.water.body, expected.water.body)
  assert.equal(approvedPublicCopy.water.storyTitle, expected.water.heading)
  assert.equal(approvedPublicCopy.water.storyBody, expected.water.story)
  assert.equal(approvedPublicCopy.water.updatesTitle, expected.water.updates)
  assert.equal(approvedPublicCopy.systems.body, expected.systems.body)
  assert.equal(approvedPublicCopy.systems.card, expected.systems.card)
  assert.equal(approvedPublicCopy.courses.body, expected.courses.body)
  assert.deepEqual([approvedPublicCopy.courses.breath, approvedPublicCopy.courses.water], expected.courses.cards)
  assert.equal(approvedPublicCopy.methodTitle, expected.method)
  assert.deepEqual([...aboutCopy.paragraphs, aboutCopy.intro, aboutCopy.disclaimer, aboutCopy.closing], expected.about.paragraphs)
  assert.deepEqual(aboutCopy.areas, expected.about.areas)
  assert.doesNotMatch(JSON.stringify({homeCopy, aboutCopy, approvedPublicCopy}), /[\u2013\u2014]/u)
})

for (const path of Object.keys(pages)) test('public projection preserves CMS state and is idempotent: ' + path, () => {
  const page = oldPage(path), before = structuredClone(page)
  const result = approvedSitePage(path, page)
  assert.deepEqual(page, before)
  assert.deepEqual(approvedSitePage(path, result), result)
  assert.equal(result.sections.length, page.sections.length - (path === '/systems' ? 1 : 0))
  for (const section of result.sections) {
    const original = before.sections.find(s => s.anchor === section.anchor)
    for (const key of ['id', 'image', 'imageAlt', 'signup']) assert.deepEqual(section[key], original[key])
    if (path !== '/' || section.anchor !== 'explore') assert.equal(section.primaryHref, original.primaryHref)
  }
  assert.equal(approvedSitePage('/unrelated', page), page)
})

test('catalog applies approved surface copy using the original destination even when policies redirect the CTA', async () => {
  const rows = catalogMetadataSeed.map((catalog, index) => ({id: index + 900, slug: 'catalog-' + index,
    catalog: {...catalog, description: 'Previous description'}}))
  const before = structuredClone(rows)
  const payload = {find: async () => ({docs: rows}), db: {pool: {query: async () => ({rows: rows.map(row => ({course_id: row.id, mode: 'interest'}))})}}}
  for (const surface of ['home', 'courses']) {
    const entries = await readCatalogEntries(payload, surface)
    assert.deepEqual(entries.map(entry => entry.body), surface === 'home' ? expected.home.courses : expected.courses.cards)
    assert.ok(entries.every(entry => entry.href.startsWith('/courses/catalog-')))
    assert.deepEqual(entries.map(entry => entry.image), rows.map(row => row.catalog.image))
  }
  assert.deepEqual(rows, before)
  const unknown = {...catalogMetadataSeed[0], href: '/courses/future', description: 'Editor owned'}
  assert.equal((await readCatalogEntries({find: async () => ({docs: [{catalog: unknown}]})}))[0].body, unknown.description)
})

for (const path of Object.keys(pages)) test('actual public renderer shows exact copy and removals from old CMS content: ' + path, async () => {
  const page = oldPage(path)
  const renderer = compile('site/renderer.tsx', {
    './data': {loadSitePage: async () => approvedSitePage(path, page),
      loadCatalogEntries: route => readCatalogEntries({find: async () => ({docs: catalogMetadataSeed.map(catalog => ({catalog: {...catalog, description: 'Previous description'}}))})}, route === '/' ? 'home' : 'courses'),
      loadLatestArticles: async () => []},
    './home': {courseOverviewPath, homeHeroForViewer}, './systems': {systemsHeroAction},
    './water-request': {waterRequestLabel}, './home-images': {uniqueHomeImages},
    './link-policy': {publicLinkProps}, './motion': {SiteMotion: () => null},
    './article-title': {ArticleTitle: ({title}) => title}, './article-image': {ArticleImage: () => null},
    './catalog-action': {CatalogAction: ({href, label}) => createElement('a', {href}, label)},
    './home-article-image': {homeArticleEntry: entry => entry},
    'next/navigation': {notFound: () => assert.fail('known published page')},
    './site.css': {}, './article-image.css': {},
  })
  const element = path === courseOverviewPath ? await renderer.CourseOverview() : await renderer.ContentPage({path})
  const window = new Window()
  try {
    window.document.body.innerHTML = renderToStaticMarkup(element)
    const doc = window.document
    const paragraphs = selector => [...doc.querySelectorAll(selector)].map(node => node.textContent)
    if (path === '/') {
      assert.equal(doc.querySelector('h1').textContent, expected.home.title)
      assert.equal(doc.querySelector('.site-hero-note'), null)
      assert.deepEqual(paragraphs('#explore .site-section-heading p'), [])
      assert.deepEqual(paragraphs('#explore .site-card p'), expected.home.domains)
      assert.deepEqual(paragraphs('#catalog .site-card p'), expected.home.courses)
      assert.equal(doc.querySelector('#explore .site-actions a'), null)
      assert.equal(doc.querySelectorAll('#catalog .site-actions a[href="/courses"]').length, 1)
    } else if (path === '/water') {
      assert.equal(doc.querySelector('h1').textContent, expected.water.title)
      assert.deepEqual(paragraphs('#water-story .site-section-heading p'), [expected.water.story])
      assert.equal(doc.querySelector('#water-story h2').textContent, expected.water.heading)
      assert.equal(doc.querySelector('#water-updates h2').textContent, expected.water.updates)
      assert.equal(doc.querySelector('#water-story .site-eyebrow, #water-updates .site-eyebrow'), null)
      assert.equal(doc.querySelectorAll('#water-updates form').length, 1)
    } else if (path === '/systems') {
      assert.deepEqual(paragraphs('.site-hero-copy > p:not(.site-eyebrow)'), [expected.systems.body])
      assert.deepEqual(paragraphs('#guides .site-card p'), [expected.systems.card])
      assert.equal(doc.querySelector('#explore'), null)
    } else if (path === '/courses') {
      assert.deepEqual(paragraphs('#catalog .site-section-heading p'), [expected.courses.body])
      assert.deepEqual(paragraphs('#catalog .site-card p'), expected.courses.cards)
      assert.equal(doc.querySelector('#catalog .site-eyebrow'), null)
    } else {
      assert.equal(doc.querySelector('#method h2').textContent, expected.method)
      assert.equal(doc.querySelector('#method .site-eyebrow'), null)
      assert.equal(doc.querySelector('main'), null, 'overview stays inside journey main')
    }
  } finally {window.happyDOM.abort()}
})
