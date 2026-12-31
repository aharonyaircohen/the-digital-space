import {bindMasaCancellationPolicy} from '../content/masa-cancellation-copy.ts'
import './register-tsx.cjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import ts from 'typescript'
import {renderToStaticMarkup} from 'react-dom/server'
import {createElement} from 'react'
import {journeySeedCopy, validJourneyCopy} from '../site/journey.ts'
import {forbiddenWords} from '../site/validation.ts'
import {waitlistCopy} from '../waitlist/copy.ts'
import {masaCopy} from '../waitlist/masa-copy.ts'
import * as landingSite from '../landing/site.ts'
import {SiteJourneys} from '../site/collections.ts'

const require = createRequire(import.meta.url)
const legacy = readFileSync(new URL('../landing/legacy/masa-banishima.tsx.txt', import.meta.url), 'utf8')
const body = readFileSync(new URL('../app/(landing)/courses/masa-banishima/body.tsx', import.meta.url), 'utf8')
export function journeyComponent(source, flags, name) {
  const output = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX}}).outputText
  const evaluated = {exports: {}}
  const load = path => path.endsWith('masa-cancellation-copy.ts') ? {bindMasaCancellationPolicy} : path.endsWith('masa-direct-approved-copy.json') ? {default:JSON.parse(readFileSync(new URL('../content/masa-direct-approved-copy.json',import.meta.url),'utf8'))} : path.endsWith('masa-short-approved-copy.json') ? {default:JSON.parse(readFileSync(new URL('../content/masa-short-approved-copy.json',import.meta.url),'utf8'))} : path.includes('landing/site') ? {...landingSite,
    courseDatesAnnounced: flags.dates, isIntroEveningVisible: () => flags.intro,
    isRegistrationOpen: () => flags.open, isScreeningEnabled: () => flags.screening}
    : path.includes('waitlist/masa-copy') ? {masaCopy} : path.includes('waitlist/copy') ? {waitlistCopy} : path.includes('_components') ? {LandingExperience: () => null, LandingNav: () => null} : path.includes('site/emphasis') ? require('../site/emphasis.tsx') : require(path)
  new Function('require', 'module', 'exports', output)(load, evaluated, evaluated.exports)
  return evaluated.exports[name]
}

test('approved journey CMS body retains exact legacy content in all branches after shell landmark and approved hero changes', () => {
  assert.equal(createHash('sha256').update(legacy).digest('hex'), '5c463e531c067e878ea22156625678c2e7510525d08655ac4e4bb3db340ad53a')
  for (const dates of [false,true]) for (const intro of [false,true]) for (const open of [false,true]) for (const screening of [false,true]) {
    const flags={dates,intro,open,screening}
    let expected=renderToStaticMarkup(createElement(journeyComponent(legacy,flags,'default')))
      .replace('href="#main"', 'href="#learner-main"')
      .replace('id="main"', 'id="learner-main"')
      .replace('<footer class="footer">', '<div class="footer">')
      .replace('</footer>', '</div>')
      .replaceAll('/courses/masa-banishima/hero.svg', '/courses/masa-banishima/hero.webp')
    const actual=renderToStaticMarkup(createElement(journeyComponent(body,flags,'JourneyBody'),{copy:journeySeedCopy}))
    // After the explicit shell landmark and approved hero asset substitutions, strict equality includes every text character, space, accessible
    // label, link and element; there is no trimming or Unicode normalization.
    const summary = !open ? journeySeedCopy.faqClosedAnswer : dates
      ? journeySeedCopy.faqAnnouncedPricePrefix + journeySeedCopy.priceLabel + journeySeedCopy.faqAnnouncedDate + (screening ? journeySeedCopy.faqAnnouncedScreening : journeySeedCopy.faqAnnouncedConsent)
      : journeySeedCopy.faqUnannouncedPricePrefix + journeySeedCopy.priceLabel + journeySeedCopy.faqUnannouncedDate + (screening ? journeySeedCopy.faqUnannouncedScreening : journeySeedCopy.faqUnannouncedConsent)
    const refund = JSON.parse(readFileSync(new URL('../content/masa-direct-approved-copy.json',import.meta.url),'utf8')).refundLine
    const paidSummary = summary + (open ? ' '+refund : '')
    const note = id => `<p class="registration-note" id="${id}">${paidSummary}</p>`
    for (const id of ['hero-registration-note', 'details-registration-note']) {
      assert.equal(actual.includes(note(id)), open, JSON.stringify({flags, id}))
      assert.equal(actual.includes(`aria-describedby="${id}"`), open)
    }
    // Remove only the two exact, asserted additions; retain the full legacy comparison.
    const legacyDetails = `<p>${screening ? journeySeedCopy.detailsScreening : journeySeedCopy.detailsConsent}</p>`
    const withoutNotes = actual.replace(' '+refund,'').replace(' '+refund,'').replace(' '+refund,'')
      .replace(`<p class="registration-note" id="hero-registration-note">${summary}</p>`, '')
      .replace(`<p class="registration-note" id="details-registration-note">${summary}</p>`, '')
      .replaceAll(/ aria-describedby="(?:hero|details)-registration-note"/g, '')
    if(open) expected=expected.replace(legacyDetails,'')
    assert.equal(withoutNotes,expected,JSON.stringify(flags))
  }
})

test('legacy exception is exact and field-scoped; changed/new restricted copy is refused', () => {
  assert.equal(validJourneyCopy(journeySeedCopy),true)
  assert.equal(validJourneyCopy(JSON.stringify(journeySeedCopy)),true)
  const field = SiteJourneys.fields.find(field => field.name === 'copy')
  assert.deepEqual(field.hooks.beforeChange[0]({value: JSON.stringify(journeySeedCopy)}), journeySeedCopy)
  assert.notEqual(validJourneyCopy('{invalid'),true)
  assert.notEqual(validJourneyCopy(JSON.stringify({...journeySeedCopy,skipLink:forbiddenWords[0]})),true)
  for(const word of forbiddenWords) assert.notEqual(validJourneyCopy({...journeySeedCopy,skipLink:word}),true)
  const restricted=Object.entries(journeySeedCopy).find(([,v])=>forbiddenWords.some(word=>v.includes(word)))
  assert.ok(restricted)
  assert.notEqual(validJourneyCopy({...journeySeedCopy,[restricted[0]]:restricted[1]+' '}),true)
  assert.notEqual(validJourneyCopy({...journeySeedCopy,skipLink:restricted[1]}),true)
  assert.notEqual(validJourneyCopy({...journeySeedCopy,unknown:'extra'}),true)
  assert.notEqual(validJourneyCopy({...journeySeedCopy,skipLink:''}),true)
  assert.notEqual(validJourneyCopy(null),true)
  assert.equal(validJourneyCopy({...journeySeedCopy,skipLink:'Editorial revision'}),true)
})

test('journey uses shared admin-only writing and published-only public access; no file fallback', () => {
  assert.equal(SiteJourneys.access.create({req:{user:null}}),false)
  assert.equal(SiteJourneys.access.update({req:{user:{role:'learner'}}}),false)
  assert.equal(SiteJourneys.access.update({req:{user:{role:'admin',disabled:true}}}),false)
  assert.equal(SiteJourneys.access.update({req:{user:{role:'admin',disabled:false}}}),true)
  assert.deepEqual(SiteJourneys.access.read({req:{user:null}}),{and:[{_status:{equals:'published'}},{archivedAt:{exists:false}}]})
  assert.equal(SiteJourneys.access.delete(),false)
  const route=readFileSync(new URL('../app/(landing)/courses/masa-banishima/page.tsx',import.meta.url),'utf8')
  assert.match(route,/loadSiteJourney\('masa-banishima'\)/)
  assert.match(route,/if \(!journey\) notFound\(\)/)
  assert.doesNotMatch(route+body,/legacy\/|journey-copy\.json|journeySeedCopy/)
})

// An editor revision must reach both decision points without changing source files.
test('signup notes use the current CMS values rather than copied seed strings', () => {
  const copy = {...journeySeedCopy, faqUnannouncedDate: ' Editorial date. ', faqUnannouncedConsent: 'Editorial signup steps.'}
  const html = renderToStaticMarkup(createElement(journeyComponent(body, {dates:false,intro:false,open:true,screening:false}, 'JourneyBody'), {copy}))
  assert.equal(html.split(' Editorial date. Editorial signup steps.').length - 1, 3)
})


test('interest actions use the resolver destination independently of checkout activation', () => {
  const Component = journeyComponent(body, {dates:false,intro:false,open:true,screening:false}, 'JourneyBody')
  for (const cta of ['/courses/masa-banishima/waitlist', '/courses/masa-banishima/interest']) {
    const html = renderToStaticMarkup(createElement(Component, {copy:journeySeedCopy, checkoutActive:false, offering:{state:'interest',cta}}))
    assert.equal(html.split(`href="${cta}"`).length - 1, 2)
    assert.equal(html.split(masaCopy.cardCta).length - 1, 2)
    for (const id of ['hero-waitlist-note','details-waitlist-note']) {
      assert.ok(html.includes(`aria-describedby="${id}"`))
      assert.ok(html.includes(`id="${id}">${masaCopy.note}</p>`))
    }
    for (const text of [journeySeedCopy.detailsClosedBadge,journeySeedCopy.detailsClosedBody,journeySeedCopy.faqClosedAnswer]) assert.ok(!html.includes(text))
    assert.ok(!html.includes('save-spot-with-price'))
    assert.ok(!html.includes('cta-price'))
  }
  for (const cta of [undefined, '', 'https://example.com', '//example.com', '/courses/evil\\path']) {
    const html = renderToStaticMarkup(createElement(Component, {copy:journeySeedCopy, offering:{state:'interest',cta}}))
    assert.ok(!html.includes('aria-describedby="hero-waitlist-note"'))
    assert.ok(!html.includes('aria-describedby="details-waitlist-note"'))
  }
  for (const screeningRequired of [false,true]) {
    const html = renderToStaticMarkup(createElement(Component, {copy:journeySeedCopy, offering:{state:'open',screeningRequired}}))
    assert.equal(html.split(`href="/courses/masa-banishima/${screeningRequired ? 'screening' : 'consent'}"`).length - 1, 2)
  }
  for (const offering of [{state:'closed'}, {state:'open'}]) {
    const html = renderToStaticMarkup(createElement(Component, {copy:journeySeedCopy, checkoutActive:false,offering}))
    assert.ok(!html.includes('save-spot-with-price'))
    assert.ok(html.includes(journeySeedCopy.detailsClosedBadge))
  }
})

test('masa-banishima waitlist has no announced cycle or introduction date', () => {
  const Component = journeyComponent(body, {dates:true,intro:true,open:true,screening:true}, 'JourneyBody')
  const html = renderToStaticMarkup(createElement(Component, {
    copy: journeySeedCopy,
    checkoutActive: false,
    offering: {state:'interest',cta:'/courses/masa-banishima/waitlist',datesAnnounced:false,introEveningVisible:false},
  }))
  assert.ok(html.includes('/courses/masa-banishima/waitlist'))
  assert.ok(!html.includes('id="intro-evening"'))
  assert.ok(!html.includes('hero-intro-link'))
  assert.ok(!html.includes(journeySeedCopy.introDate))
  assert.ok(!html.includes('cta-price'))
  assert.ok(!html.includes('href="/courses/masa-banishima/consent"'))
  assert.ok(!html.includes('href="/courses/masa-banishima/screening"'))
})
