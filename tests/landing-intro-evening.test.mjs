import {journeySource} from './journey-source.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  courseDatesAnnounced,
  introEveningCutoff,
  isIntroEveningVisible,
  landingRevalidateSeconds,
  isRegistrationOpen,
} from '../landing/site.ts'

const cutoff = new Date('2026-12-06T22:00:00+02:00')

test('the intro-evening cut-off is 6.12.2026 22:00 Israel time (+02:00)', () => {
  assert.equal(introEveningCutoff.toISOString(), cutoff.toISOString())
  assert.equal(introEveningCutoff.getTime(), Date.parse('2026-12-06T22:00:00+02:00'))
})

test('intro evening is visible before the cut-off and hidden at and after it', () => {
  assert.equal(isIntroEveningVisible(new Date('2026-12-06T21:59:59+02:00')), true)
  assert.equal(isIntroEveningVisible(new Date('2026-12-06T20:00:00+02:00')), true)
  assert.equal(isIntroEveningVisible(new Date('2026-11-29T22:00:00+02:00')), true)
  assert.equal(isIntroEveningVisible(cutoff), false)
  assert.equal(isIntroEveningVisible(new Date('2026-12-06T22:00:00+02:00')), false)
  assert.equal(isIntroEveningVisible(new Date('2026-12-06T22:00:01+02:00')), false)
  assert.equal(isIntroEveningVisible(new Date('2026-12-07T00:00:00+02:00')), false)
})

test('intro evening follows a mocked clock across the cut-off', (t) => {
  t.mock.timers.enable({apis: ['Date'], now: Date.parse('2026-12-06T21:59:59+02:00')})
  assert.equal(isIntroEveningVisible(), true)
  t.mock.timers.tick(1000)
  assert.equal(isIntroEveningVisible(), false)
  t.mock.timers.tick(60_000)
  assert.equal(isIntroEveningVisible(), false)
})

test('request-time CMS rendering keeps the intro cut-off effective without a deploy', async () => {
  assert.equal(landingRevalidateSeconds, 300)
  const page = journeySource()
  assert.match(page, /export const revalidate = 300\b/)
  assert.match(page, /export const dynamic = 'force-dynamic'/)
  assert.doesNotMatch(page, /export const revalidate = landingRevalidateSeconds/)
})

test('registration is open by default and closes only for explicit false-like values', () => {
  assert.equal(isRegistrationOpen({}), true)
  assert.equal(isRegistrationOpen({REGISTRATION_OPEN: 'false'}), false)
})

test('courseDatesAnnounced defaults to false while cycle-2 dates are postponed', () => {
  assert.equal(courseDatesAnnounced, false)
})

test('the landing page gates the intro evening on the flag and the cut-off', async () => {
  const page = journeySource()
  assert.match(page, /const showIntroEvening = offering \? offering.introEveningVisible : courseDatesAnnounced && isIntroEveningVisible\(\)/)
  assert.match(page, /\{showIntroEvening \? <a className="hero-intro-link"/)
  assert.match(page, /\{showIntroEvening \? \(\s*<section className="guide" id="intro-evening"/)
})

test('with the flag false, dated copy stays behind the flag-gated branches', async () => {
  const page = journeySource()
  assert.equal(courseDatesAnnounced, false)

  const introStart = page.indexOf('{showIntroEvening ? (')
  const introEnd = page.indexOf(') : null}', introStart)
  assert.ok(introStart !== -1 && introEnd > introStart, 'Intro-evening section should be conditional')
  const introDateIndex = page.indexOf('6.12')
  assert.ok(
    introDateIndex > introStart && introDateIndex < introEnd,
    '6.12 should appear only inside the flag/cut-off gated intro-evening section',
  )

  const faqBranchStart = page.indexOf('{courseDatesAnnounced ?')
  const faqBranchElse = page.indexOf(' : <>', faqBranchStart)
  assert.ok(faqBranchStart !== -1 && faqBranchElse > faqBranchStart, 'FAQ should branch on courseDatesAnnounced')
  const faqDateIndex = page.indexOf('7.12')
  assert.ok(
    faqDateIndex > faqBranchStart && faqDateIndex < faqBranchElse,
    '7.12 should appear only inside the flag-true FAQ branch',
  )

  assert.ok(page.includes('המועד החדש יפורסם בקרוב'), 'Postponed-date line should be present in the page source')
})
