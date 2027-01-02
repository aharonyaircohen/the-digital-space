import './register-tsx.cjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {Window} from 'happy-dom'
import ts from 'typescript'
import {approvedSitePage, normalizePublicText} from '../site/page-copy.ts'
import {manualDemoPhoto} from '../content/manual-system-media.ts'
import {approvedPublicCopy} from '../site/approved-public-copy.ts'
import {homeDigitalSpaceCopy as compactCopy} from '../site/home-digital-space-copy.ts'
import {homeCopy, aboutCopy} from '../site/home-about-copy.ts'
import {buildSiteHome, homeContentPath, courseOverviewPath, homeHeroForViewer} from '../site/home.ts'
import {buildSystemsPage, systemsHeroAction} from '../site/systems.ts'
import {homeSeed, waterSeed, catalogSeed, catalogMetadataSeed} from '../site/seed.ts'
import {readCatalogEntries} from '../site/catalog.ts'
import {waterRequestLabel} from '../site/water-request.ts'
import {uniqueHomeImages} from '../site/home-images.ts'
import {publicLinkProps} from '../site/link-policy.ts'
import {journeyCopy, journeySeedCopy, validJourneyCopy} from '../site/journey.ts'
import approval from '../ops/qa/approved-site-copy.cjs'

const require = createRequire(import.meta.url)
const expected = approval.expectedCopy(new URL('..', import.meta.url).pathname)
function compile(file, dependencies) {
  const output = ts.transpileModule(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX},
  }).outputText
  const mod = {exports: {}}
  new Function('require', 'module', 'exports', output)(name => dependencies[name] ?? createRequire(new URL('../' + file, import.meta.url))(name), mod, mod.exports)
  return mod.exports
}
const pages = {
  '/': buildSiteHome(homeSeed, catalogSeed), '/water': waterSeed, '/courses': catalogSeed,
  '/about': {...homeSeed, sections: []},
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
  for (const section of page.sections) {
    if (section.anchor === 'results') section.body = homeSeed.sections.find(s => s.anchor === 'results').body.replace('0-10', '0–10').replace(' - ', ' — ')
    if (section.note && !section.note.startsWith('source:')) section.note += ' CMS–preserved—text'
  }
  if (path === '/') {
    page.sections[0].note = 'Previous CMS caption'
    page.sections.find(s => s.anchor === 'explore').primaryLabel = 'Previous duplicate CTA'
    page.sections.find(s => s.anchor === 'explore').primaryHref = '/courses'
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
    '../content/manual-system-media': {manualDemoPhoto},
    './page-copy': {normalizePublicText},
    './data': {loadSitePage: async () => approvedSitePage(path, page),
      loadCatalogEntries: route => readCatalogEntries({find: async () => ({docs: catalogMetadataSeed.map(catalog => ({catalog: {...catalog, title: catalog.title + (path === '/' ? ' CMS-title-text' : ' CMS–title—text'), formatLabel: 'CMS–format—label', statusLabel: 'CMS–status—label', description: 'Previous description'}}))})}, route === '/' ? 'home' : 'courses'),
      loadLatestArticles: async () => [{title: path === '/' ? 'CMS-article-title' : 'CMS–article—title', body: 'CMS—article–body', href: '/articles/keep–—'}]},
    './home': {courseOverviewPath, homeHeroForViewer}, './systems': {systemsHeroAction},
    './water-request': {waterRequestLabel}, './home-images': {uniqueHomeImages},
    './link-policy': {publicLinkProps}, './motion': {SiteMotion: () => null},
    './article-title': {ArticleTitle: ({title}) => title}, './article-image': {ArticleImage: () => null},
    './catalog-action': {CatalogAction: ({href, label}) => createElement('a', {href}, label)},
    './home-article-image': {homeArticleEntry: entry => entry},
    'next/navigation': {notFound: () => assert.fail('known published page')},
    './site.css': {}, './home-canonical.css': {}, './article-image.css': {},
  })
  const about = compile('app/(learner)/about/page.tsx', {
    '../../../site/home-about-copy': {aboutCopy}, '../../../site/seo': {},
    '../../../site/site.css': {}, '../../../site/about.css': {},
  })
  const journey = compile('app/(landing)/courses/masa-banishima/body.tsx', {
    '../../../../waitlist/copy': require('../waitlist/copy.ts'),
    '../../../../landing/site': require('../landing/site.ts'),
    './_components/LandingNav': {LandingNav: () => null},
    './_components/Testimonials': {meetingTime: '', Testimonials: () => assert.fail('short landing remains off'), ResearchLink: () => assert.fail('short landing remains off')},
    './_components/experience': {LandingExperience: () => null},
  })
  const overview = path === courseOverviewPath ? await renderer.CourseOverview() : null
  const element = path === '/about' ? createElement(about.default)
    : path === courseOverviewPath ? createElement(journey.JourneyBody, {
      copy: journeyCopy(injectedJourneyCopy()),
      checkoutActive: false, overview,
    }) : await renderer.ContentPage({path})
  const window = new Window()
  try {
    window.document.body.innerHTML = renderToStaticMarkup(element)
    const doc = window.document
    assert.doesNotMatch(doc.body.textContent, /[\u2013\u2014]/u, path + ' complete rendered text uses plain hyphens')
    if (path === courseOverviewPath) {
      const original = page.sections.find(s => s.anchor === 'results').body
      assert.ok(doc.body.textContent.includes(original.replace(/[\u2013\u2014]/gu, '-')))
    }
    if (path === '/' || path === '/courses') assert.ok(doc.body.textContent.includes('CMS-title-text'))
    const paragraphs = selector => [...doc.querySelectorAll(selector)].map(node => node.textContent)
    if (path === '/') {
      assert.ok(doc.body.textContent.includes('CMS-article-title'))
      assert.equal(doc.querySelector('h1').textContent, expected.home.title)
      assert.equal(doc.querySelector('.site-hero-note'), null)
      assert.deepEqual(paragraphs('.site-hero-copy > p:not(.site-eyebrow)'), [compactCopy.L])
      assert.deepEqual(paragraphs('#explore .site-card p'), expected.home.domains.map(value=>value.replaceAll('**','')))
      assert.deepEqual(paragraphs('#catalog .site-card p'), expected.home.courses.map(value=>value.replaceAll('**','')))
      assert.equal(doc.querySelector('#explore .site-actions a'), null)
      assert.equal(doc.querySelectorAll('#catalog .site-actions a[href="/courses"]').length, 1)
    } else if (path === '/water') {
      assert.equal(doc.querySelector('h1').textContent, expected.water.title)
      assert.deepEqual(paragraphs('#water-story .site-section-heading p'), [expected.water.story.replaceAll('**','')])
      assert.equal(doc.querySelector('#water-story h2').textContent, expected.water.heading)
      assert.equal(doc.querySelector('#water-updates'), null)
      assert.equal(doc.querySelector('#water-story .site-eyebrow, #water-updates .site-eyebrow'), null)
      assert.equal(doc.querySelectorAll('main form').length, 0)
    } else if (path === '/systems') {
      assert.deepEqual(paragraphs('.site-hero-copy > p:not(.site-eyebrow)'), [expected.systems.body])
      assert.deepEqual(paragraphs('#guides .site-card p'), [expected.systems.card])
      assert.equal(doc.querySelector('#explore'), null)
    } else if (path === '/courses') {
      assert.deepEqual(paragraphs('#catalog .site-section-heading p'), [expected.courses.body])
      assert.deepEqual(paragraphs('#catalog .site-card p'), expected.courses.cards.map(value=>value.replaceAll('**','')))
      assert.equal(doc.querySelector('#catalog .site-eyebrow'), null)
    } else if (path === '/about') {
      assert.ok(doc.body.textContent.includes(expected.about.paragraphs[0]))
    } else {
      assert.equal(doc.querySelector('#method h2').textContent, expected.method)
      assert.equal(doc.querySelector('#method .site-eyebrow'), null)
      assert.equal(doc.querySelectorAll('main').length, 1, 'overview stays inside journey main')
    }
  } finally {window.happyDOM.abort()}
})

test('display normalization preserves CMS words, nested text, links and identifiers', () => {
  for (const path of ['/water', '/systems', '/courses', '/about', '/courses/masa-banishima', courseOverviewPath]) {
    const section = {type: 'richText', anchor: 'preserved', id: 'id–—',
      title: 'CMS–title—text', body: '0–10 — CMS text', primaryHref: '/keep–—', image: '/keep–—.png',
      entries: [{title: 'CMS–entry—title', body: 'CMS—entry–body', href: '/keep–—'}],
      signup: {nameLabel: 'CMS–name—label', enabled: true, topic: 'water'}}
    const page = {sections: [section]}, before = structuredClone(page)
    const result = approvedSitePage(path, page).sections.find(s => s.anchor === 'preserved')
    assert.equal(result.body, '0-10 - CMS text')
    assert.equal(result.entries[0].body, 'CMS-entry-body')
    assert.equal(result.signup.nameLabel, 'CMS-name-label')
    for (const key of ['id', 'image', 'primaryHref']) assert.equal(result[key], section[key])
    assert.equal(result.entries[0].href, section.entries[0].href)
    assert.deepEqual(page, before)
  }
  assert.doesNotMatch(readFileSync(new URL('../site/seed.ts', import.meta.url), 'utf8'), /[\u2013\u2014]/u)
})

function injectedJourneyCopy() {
  // Retain field-specific restricted-copy exceptions; inject every other display field.
  return Object.fromEntries(Object.entries(journeySeedCopy).map(([key, text]) => {
    const injected = {...journeySeedCopy, [key]: text + ' CMS–preserved—text'}
    return [key, validJourneyCopy(injected) === true ? injected[key] : text]
  }))
}

test('journey display projection binds the approved recordings answer and normalizes other CMS text without mutation', () => {
  const stored = injectedJourneyCopy(), before = structuredClone(stored)
  assert.match(JSON.stringify(stored), /[\u2013\u2014]/u)
  assert.equal(validJourneyCopy(stored), true)
  for (const input of [stored, JSON.stringify(stored)]) {
    const result = journeyCopy(input)
    assert.deepEqual(result, Object.fromEntries(Object.entries(stored).map(([key, text]) => [key, key === 'faqLiveAnswer' ? journeySeedCopy.faqLiveAnswer : text.replace(/[\u2013\u2014]/gu, '-') ])))
    assert.deepEqual(journeyCopy(result), result)
  }
  assert.deepEqual(stored, before)
  assert.throws(() => journeyCopy({...stored, unexpected: 'text'}))
  assert.throws(() => journeyCopy({...stored, heroTitle: ''}))
  assert.throws(() => journeyCopy({...stored, heroTitle: 'צריך'}))
})

test('published CMS menu labels normalize through SiteShell, SiteHeader and breadcrumbs without mutations', async () => {
  const stored = {id: 'menu–—', key: 'primary', links: [
    {id: 'link–—', href: '/water', label: 'CMS–menu—label'},
    {href: '/hidden', label: 'Hidden–—label'},
  ]}, before = structuredClone(stored)
  const data = compile('site/data.ts', {
    '../cms/public-routes': {publicPathIsVisible: async (_, href) => href !== '/hidden'},
    react: {...require('react'), cache: fn => fn},
    'next/server': {connection: async () => {}},
    payload: {getPayload: async () => ({find: async query => {
      assert.equal(query.collection, 'site-menus')
      assert.equal(query.overrideAccess, false)
      assert.equal(query.draft, false)
      return {docs: [stored]}
    }})},
    '@payload-config': {}, './articles': {}, './catalog': {},
    './home': {homeContentPath}, './page-copy': {approvedSitePage},
    './public-text': require('../site/public-text.ts'),
  })
  const menu = await data.loadSiteMenu('primary')
  assert.deepEqual(menu.links, [{...stored.links[0], label: 'CMS-menu-label'}])
  assert.deepEqual(stored, before)
  const header = compile('app/(learner)/_components/site-header.tsx', {
    'next/navigation': {usePathname: () => '/water/child', useSearchParams: () => new URLSearchParams()},
    'next/link': {default: 'a'},
    './learner-theme': {LearnerThemeControl: () => null, ThemeModeSelect: () => null},
    '../../../auth/learner-logout': {},
    '../../../site/link-policy': {publicLinkProps},
    '../../../site/learning-area': require('../site/learning-area.ts'),
    '../../../site/navigation': require('../site/navigation.ts'),
    './account-copy': require('../app/(learner)/_components/account-copy.ts'),
    './learner-nav-identity': require('../app/(learner)/_components/learner-nav-identity.ts'),
  })
  const breadcrumbs = compile('app/(learner)/_components/site-breadcrumbs.tsx', {
    'next/navigation': {usePathname: () => '/water/child'},
    './breadcrumb-parent': require('../app/(learner)/_components/breadcrumb-parent.ts'),
    './back-to': {BackTo: ({href, children}) => createElement('a', {href}, children)},
  })
  const chrome = compile('app/(learner)/_components/site-chrome.tsx', {
    './site-header': header, './site-breadcrumbs': breadcrumbs,
    './site-footer': {SiteFooter: () => null},
  })
  const shell = compile('app/(learner)/_components/site-shell.tsx', {
    '../../../site/learning-area': require('../site/learning-area.ts'),
    '../../../content/visibility': require('../content/visibility.ts'),
    'next/headers': {}, './preview-config': {},
    './account-copy': require('../app/(learner)/_components/account-copy.ts'),
    '../../../site/data': {...data, loadCatalogEntries: async () => [], sitePayload: async () => ({})},
    '../../../cms/public-routes': {publicPathIsVisible: async () => false},
    './learner-data': {readLearnerAuth: async () => ({user: null})},
    './site-chrome': chrome,
  })
  const html = renderToStaticMarkup(await shell.SiteShell({children: createElement('main', null, 'Body')}))
  const window = new Window()
  try {
    window.document.body.innerHTML = html
    assert.doesNotMatch(window.document.body.textContent, /[\u2013\u2014]/u)
    assert.ok(window.document.querySelector('header').textContent.includes('CMS-menu-label'))
    assert.ok(window.document.querySelector('[data-site-breadcrumbs]').textContent.includes('CMS-menu-label'))
  } finally {window.happyDOM.abort()}
  assert.deepEqual(stored, before)
})
