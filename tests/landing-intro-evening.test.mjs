import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {
  introEveningCutoff,
  isIntroEveningVisible,
  landingRevalidateSeconds,
  registrationOpen,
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

test('the landing page revalidates every five minutes so the cut-off appears without a deploy', async () => {
  assert.equal(landingRevalidateSeconds, 300)
  const page = await readFile(new URL('../app/(landing)/courses/masa-banishima/page.tsx', import.meta.url), 'utf8')
  assert.match(page, /export const revalidate = 300\b/)
  assert.match(page, /export const dynamic = 'force-static'/)
  assert.doesNotMatch(page, /export const revalidate = landingRevalidateSeconds/)
})

test('registrationOpen defaults to true and is not used to hide registration copy', () => {
  assert.equal(registrationOpen, true)
})
