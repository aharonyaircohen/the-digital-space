import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import ts from 'typescript'
import {renderToStaticMarkup} from 'react-dom/server'
import {createElement} from 'react'
import {Window} from 'happy-dom'
import * as seo from '../site/seo.ts'
import approvedCopy from './home-about-expected.cjs'
import {approvedHomePage, buildSiteHome, homeCatalogEntries, homeHeroForViewer} from '../site/home.ts'
import {homeSeed, catalogSeed, catalogMetadataSeed} from '../site/seed.ts'
import {approvedSitePage} from '../site/page-copy.ts'
import {breadcrumbParent} from '../app/(learner)/_components/breadcrumb-parent.ts'

const expected = approvedCopy()
const require = createRequire(import.meta.url)
function compile(file, dependencies) {
  const output = ts.transpileModule(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX},
  }).outputText
  const mod = {exports: {}}
  new Function('require', 'module', 'exports', output)(name => dependencies[name] ?? require(name), mod, mod.exports)
  return mod.exports
}

test('approved Home copy applies verbatim to existing CMS data without mutating editorial records', () => {
  const existing = structuredClone(buildSiteHome(homeSeed, catalogSeed))
  existing.sections.push({type: 'richText', anchor: 'about', title: 'אני אהרון כהן', eyebrow: 'נעים להכיר'})
  existing.sections[0].title = 'Old published hero'
  existing.sections[0].body = 'Old published subtitle'
  existing.sections[0].secondaryHref = '#about'
  existing.sections.find(s => s.anchor === 'explore').body = 'Old published domains intro'
  existing.sections.find(s => s.anchor === 'explore').entries.forEach(entry => {entry.body = 'Old domain description'; entry.linkLabel = 'Old action'})
  existing.sections.find(s => s.anchor === 'catalog').body = 'Old published catalog intro'
  const before = structuredClone(existing)
  const result = approvedHomePage(existing)
  assert.deepEqual(existing, before)
  assert.deepEqual(result.sections.map(section => section.anchor), ['space', 'space-key', 'explore', 'catalog', 'latest-articles', 'space-guidance', 'space-play'])
  for (const [key, value] of Object.entries(expected.hero)) assert.equal(result.sections[0][key], value)
  assert.equal(result.sections[0].primaryHref, '/courses')
  assert.equal(result.sections[0].secondaryHref, '/about')
  assert.equal(result.seo.description, expected.hero.body)
  assert.equal(result.sections.find(s => s.anchor === 'explore').title, expected.explore.title)
  assert.equal(result.sections.find(s => s.anchor === 'explore').body, expected.explore.body)
  expected.explore.entries.forEach((entry, index) => {
    for (const [key, value] of Object.entries(entry)) assert.equal(result.sections.find(s => s.anchor === 'explore').entries[index][key], value)
    assert.equal(result.sections.find(s => s.anchor === 'explore').entries[index].image, before.sections.find(s => s.anchor === 'explore').entries[index].image)
    assert.equal(result.sections.find(s => s.anchor === 'explore').entries[index].href, before.sections.find(s => s.anchor === 'explore').entries[index].href)
  })
  assert.equal(result.sections.find(s => s.anchor === 'catalog').title, expected.catalog.title)
  assert.equal(result.sections.find(s => s.anchor === 'catalog').body, expected.catalog.body)
  assert.deepEqual(result.sections.find(s => s.anchor === 'latest-articles'), before.sections.find(s => s.anchor === 'latest-articles'), 'articles remain editor owned')
  assert.deepEqual(approvedHomePage(result), result, 'projection is idempotent')
  for (const signedIn of [false, true]) {
    const hero = homeHeroForViewer(result.sections[0], signedIn)
    assert.equal(hero.secondaryLabel, 'מי אני')
    assert.equal(hero.secondaryHref, '/about')
    assert.equal(hero.primaryHref, signedIn ? '/learn' : '/courses')
  }
})

test('Home course descriptions override old copy while preserving catalog state and unknown offerings', () => {
  const entries = catalogMetadataSeed.map(entry => ({...entry, body: entry.description}))
  entries.push({href: '/courses/future', body: 'Editor owned future offering'})
  const before = structuredClone(entries)
  const result = homeCatalogEntries(entries)
  assert.deepEqual(result.slice(0, 2).map(entry => entry.body), expected.catalog.descriptions)
  result.slice(0, 2).forEach((entry, index) => assert.deepEqual({...entry, body: before[index].body}, before[index]))
  assert.deepEqual(result[2], before[2])
  assert.deepEqual(entries, before)
  assert.deepEqual(homeCatalogEntries([]), [])
})

test('real public page loader projects old Home records, leaves other routes alone and handles missing content', async () => {
  let page = {...structuredClone(homeSeed), path: '/home'}
  const before = structuredClone(page)
  const queries = []
  const data = compile('site/data.ts', {
    react: {cache: fn => fn}, 'next/server': {connection: async () => {}},
    payload: {getPayload: async () => ({find: async query => {queries.push(query); return {docs: page ? [page] : []}}})},
    '@payload-config': {default: {}}, './home': {homeContentPath: '/home'}, './page-copy': {approvedSitePage},
    '../cms/public-routes': {}, './articles': {}, './catalog': {},
    './public-text': require('../site/public-text.ts'),
  })
  for (const path of ['/', '/home']) {
    const loaded = await data.loadSitePage(path)
    assert.equal(loaded.sections[0].title, expected.hero.title)
    assert.equal(loaded.sections.some(section => section.anchor === 'about'), false)
    assert.equal(queries.at(-1).where.path.equals, '/home')
    assert.equal(queries.at(-1).overrideAccess, false)
    assert.equal(queries.at(-1).draft, false)
  }
  assert.deepEqual(page, before)
  assert.equal((await data.loadSitePage('/water')).sections[0].title, approvedSitePage('/water', page).sections[0].title)
  assert.equal(await data.loadSitePage('/unrelated'), page)
  page = null
  assert.equal(await data.loadSitePage('/'), null)
})

test('actual About route renders every approved paragraph, list item and a clean isolated mailto', () => {
  const route = compile('app/(learner)/about/page.tsx', {
    '../../../site/home-about-copy': require('../site/home-about-copy.ts'),
    '../../../site/seo': seo,
    '../../../site/site.css': {}, '../../../site/about.css': {},
  })
  const window = new Window()
  try {
    window.document.body.innerHTML = renderToStaticMarkup(createElement(route.default))
    const doc = window.document
    assert.equal(doc.querySelectorAll('main').length, 1)
    assert.equal(doc.querySelector('main').id, 'learner-main')
    assert.equal(doc.querySelectorAll('h1').length, 1)
    assert.equal(doc.querySelector('h1').textContent, expected.about.title)
    assert.deepEqual([...doc.querySelectorAll('p')].map(node => node.textContent), [...expected.about.paragraphs, expected.about.intro, expected.about.disclaimer, expected.about.closing])
    assert.deepEqual([...doc.querySelectorAll('li')].map(node => node.textContent), expected.about.areas)
    assert.ok(doc.body.textContent.includes(expected.about.paragraphs[0]))
    const contact = doc.querySelector('a')
    assert.equal(contact.getAttribute('href'), 'mailto:' + expected.about.email)
    assert.equal(contact.textContent, expected.about.email)
    assert.equal(contact.getAttribute('dir'), 'ltr')
    assert.equal(contact.parentElement.textContent, expected.about.closing)
    assert.equal(doc.querySelectorAll('form, script, iframe').length, 0)
  } finally {window.happyDOM.abort()}
})

test('About metadata uses shared canonical, social metadata and staging indexing policy', () => {
  const route = compile('app/(learner)/about/page.tsx', {
    '../../../site/home-about-copy': require('../site/home-about-copy.ts'), '../../../site/seo': seo,
    '../../../site/site.css': {}, '../../../site/about.css': {},
  })
  const priorEnvironment = process.env.APP_ENV
  const prior = process.env.SERVER_URL
  const priorRender = process.env.RENDER
  const priorHost = process.env.RENDER_EXTERNAL_HOSTNAME
  try {
    process.env.APP_ENV = 'staging'
    process.env.RENDER = 'true'
    process.env.RENDER_EXTERNAL_HOSTNAME = 'bootstrap-proof.onrender.com'
    process.env.SERVER_URL = 'https://staging.example.test'
    const metadata = route.generateMetadata()
    assert.deepEqual(metadata.title, {absolute: expected.about.title})
    assert.equal(metadata.description, expected.about.subtitle)
    assert.equal(metadata.alternates.canonical, 'https://staging.example.test/about')
    assert.equal(metadata.openGraph.url, metadata.alternates.canonical)
    assert.equal(metadata.openGraph.locale, 'he_IL')
    assert.equal(metadata.twitter.description, expected.about.subtitle)
    assert.deepEqual(metadata.robots, {index: false, follow: false})
    process.env.APP_ENV = 'production'
    assert.deepEqual(route.generateMetadata().robots, {index: true, follow: true})
  } finally {
    if (priorEnvironment === undefined) delete process.env.APP_ENV
    else process.env.APP_ENV = priorEnvironment
    if (priorRender === undefined) delete process.env.RENDER
    else process.env.RENDER = priorRender
    if (priorHost === undefined) delete process.env.RENDER_EXTERNAL_HOSTNAME
    else process.env.RENDER_EXTERNAL_HOSTNAME = priorHost
    if (prior === undefined) delete process.env.SERVER_URL
    else process.env.SERVER_URL = prior
  }
})

test('About has a Home breadcrumb and a global footer destination', () => {
  for (const path of ['/about', '/about/']) assert.deepEqual(breadcrumbParent(path, []), {href: '/', label: 'המרחב הדיגיטלי'})
  const footer = readFileSync(new URL('../app/(learner)/_components/site-footer.tsx', import.meta.url), 'utf8')
  assert.match(footer, /href="\/about"[^>]*>אודות<\/LearnerLink>/)
  assert.match(readFileSync(new URL('../app/sitemap.ts', import.meta.url), 'utf8'), /'\/about'/)
})
