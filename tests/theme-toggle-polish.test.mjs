import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const q2t = require('../ops/qa/q2-theme-toggle.cjs')
const helper = require('../ops/qa/theme-icon-only.cjs')

const componentSource = readFileSync(
  new URL('../app/(learner)/_components/learner-theme.tsx', import.meta.url), 'utf8')

function radiosFor(mode, overrides = {}) {
  return helper.MODES.map((m) => ({
    mode: m,
    checked: m === mode,
    ariaLabel: helper.expectedName(m, mode),
    title: helper.LABELS[m],
    text: '',
    width: 52,
    height: 52,
    visible: true,
    disabled: false,
    ...overrides[m],
  }))
}

test('theme-toggle QA shares canonical labels, group selector and modes with the helper', () => {
  assert.deepEqual([...q2t.Q2T_WIDTHS], [
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
  ])
  for (const mode of helper.MODES) {
    assert.ok(componentSource.includes(`label: '${helper.LABELS[mode]}'`),
      `component keeps Hebrew label for ${mode}`)
  }
  assert.ok(componentSource.includes('aria-label="ערכת צבעים"'), 'group label kept')
  assert.ok(componentSource.includes("', נבחר'") && componentSource.includes("', לא נבחר'"),
    'state suffixes kept')
})

test('keyboard expectation table covers RTL arrows, wrap, Home/End and non-navigation keys', () => {
  const table = {
    system: { ArrowRight: 'dark', ArrowUp: 'dark', ArrowLeft: 'light', ArrowDown: 'light', Home: 'system', End: 'dark' },
    light: { ArrowRight: 'system', ArrowUp: 'system', ArrowLeft: 'dark', ArrowDown: 'dark', Home: 'system', End: 'dark' },
    dark: { ArrowRight: 'light', ArrowUp: 'light', ArrowLeft: 'system', ArrowDown: 'system', Home: 'system', End: 'dark' },
  }
  for (const [mode, keys] of Object.entries(table)) {
    for (const [key, expected] of Object.entries(keys)) {
      assert.equal(q2t.Q2T_expectedAfterKey(mode, key), expected, `${mode} ${key}`)
    }
    assert.equal(q2t.Q2T_expectedAfterKey(mode, 'Enter'), null)
    assert.equal(q2t.Q2T_expectedAfterKey(mode, 'Space'), null)
    assert.equal(q2t.Q2T_expectedAfterKey(mode, 'Tab'), null)
  }
  assert.equal(q2t.Q2T_expectedAfterKey('bogus', 'ArrowLeft'), null)
})

test('snapshot evaluator: implicit default requires matching paint and no persistence', () => {
  const implicit = {
    attr: 'dark', stored: null, cookie: null,
    groups: [{ radios: radiosFor('system') }],
    native: { inline: 'dark', computed: 'dark' },
  }
  const ok = q2t.Q2T_evaluateSnapshot(implicit, { mode: 'system', systemEffective: 'dark', explicit: false })
  assert.equal(ok.ok, true, JSON.stringify(ok.problems))

  const persisted = q2t.Q2T_evaluateSnapshot(
    { ...implicit, stored: 'dark', cookie: 'dark' },
    { mode: 'system', systemEffective: 'dark', explicit: false })
  assert.equal(persisted.ok, false)
  assert.equal(persisted.reasonCode, 'implicit-persistence-present')

  const wrongNative = q2t.Q2T_evaluateSnapshot(
    { ...implicit, native: { inline: 'light', computed: 'light' } },
    { mode: 'system', systemEffective: 'dark', explicit: false })
  assert.equal(wrongNative.ok, false)
  assert.equal(wrongNative.reasonCode, 'native-scheme-mismatch')
})

test('snapshot evaluator: explicit choices win over opposite OS and stores must agree', () => {
  const darkExplicit = {
    attr: 'dark', stored: 'dark', cookie: 'dark',
    groups: [{ radios: radiosFor('dark') }],
    native: { inline: 'dark', computed: 'dark' },
  }
  assert.equal(q2t.Q2T_evaluateSnapshot(darkExplicit,
    { mode: 'dark', systemEffective: 'light', explicit: true }).ok, true)

  const storeDrift = q2t.Q2T_evaluateSnapshot({ ...darkExplicit, stored: 'light' },
    { mode: 'dark', systemEffective: 'light', explicit: true })
  assert.equal(storeDrift.ok, false)
  assert.equal(storeDrift.reasonCode, 'snapshot-mismatch')

  const wrongScheme = q2t.Q2T_evaluateSnapshot(
    { ...darkExplicit, attr: 'light', native: { inline: 'light', computed: 'light' } },
    { mode: 'dark', systemEffective: 'light', explicit: true })
  assert.equal(wrongScheme.ok, false)

  const systemExplicit = {
    attr: 'light', stored: 'system', cookie: 'system',
    groups: [{ radios: radiosFor('system') }],
    native: { inline: 'light', computed: 'light' },
  }
  assert.equal(q2t.Q2T_evaluateSnapshot(systemExplicit,
    { mode: 'system', systemEffective: 'light', explicit: true }).ok, true)
})

test('snapshot evaluator rejects bad accessible names and undersized targets', () => {
  const base = {
    attr: 'light', stored: 'light', cookie: 'light',
    groups: [{ radios: radiosFor('light') }],
    native: { inline: 'light', computed: 'light' },
  }
  // Selected light radio must announce 'בהיר, נבחר' (learner-theme.tsx state suffix);
  // announcing the not-selected suffix is a wrong accessible name/state.
  const badName = structuredClone(base)
  badName.groups[0].radios[1].ariaLabel = 'בהיר, לא נבחר'
  assert.equal(q2t.Q2T_evaluateSnapshot(badName,
    { mode: 'light', systemEffective: 'dark', explicit: true }).ok, false)

  const badOtherName = structuredClone(base)
  badOtherName.groups[0].radios[0].ariaLabel = 'לפי המכשיר, נבחר'
  assert.equal(q2t.Q2T_evaluateSnapshot(badOtherName,
    { mode: 'light', systemEffective: 'dark', explicit: true }).ok, false)

  const tiny = structuredClone(base)
  tiny.groups[0].radios[0].width = 43
  assert.equal(q2t.Q2T_evaluateSnapshot(tiny,
    { mode: 'light', systemEffective: 'dark', explicit: true }).ok, false)
})

test('paint sequences: good, missing frames, pre-root, body-visible wrong, hydrated wrong', () => {
  const good = (phase, eff = 'light') => ({
    phase, hasRoot: true, hasBody: true, dark: eff === 'dark', light: eff === 'light', cs: eff,
  })
  assert.equal(q2t.Q2T_evaluatePaint(
    [good('first-frame'), good('domcontentloaded'), good('hydrated')], 'light', true).ok, true)

  assert.ok(q2t.Q2T_evaluatePaint([good('domcontentloaded')], 'light', true)
    .problems.includes('paint-missing-first-frame'))
  assert.ok(q2t.Q2T_evaluatePaint([good('first-frame')], 'light', true)
    .problems.includes('paint-missing-domcontentloaded'))

  const preRoot = { phase: 'first-frame', hasRoot: false, hasBody: false, dark: false, light: false, cs: '' }
  assert.equal(q2t.Q2T_evaluatePaint([preRoot, good('domcontentloaded'), good('hydrated')], 'light', true).ok, true)
  // First-frame + DOMContentLoaded alone never prove the run reached its
  // confirmed endpoint: the hydrated checkpoint is required by default.
  assert.ok(q2t.Q2T_evaluatePaint([preRoot, good('domcontentloaded')], 'light', true)
    .problems.includes('paint-missing-hydrated'))

  const visibleWrong = { phase: 'first-frame', hasRoot: true, hasBody: true, dark: true, light: false, cs: 'dark' }
  assert.ok(q2t.Q2T_evaluatePaint([visibleWrong, good('domcontentloaded'), good('hydrated')], 'light', true)
    .problems.includes('paint-first-frame-wrong'))

  assert.ok(q2t.Q2T_evaluatePaint(
    [good('first-frame'), good('domcontentloaded'), good('hydrated', 'dark')], 'light', true)
    .problems.includes('paint-hydrated-wrong'))

  const conflict = { phase: 'first-frame', hasRoot: true, hasBody: true, dark: true, light: true, cs: 'light' }
  assert.ok(q2t.Q2T_evaluatePaint([conflict, good('domcontentloaded')], 'light', true).ok === false)

  assert.ok(q2t.Q2T_evaluatePaint([good('first-frame'), good('domcontentloaded')], 'light', null)
    .problems.includes('paint-head-order'))
})

test('paint sequences: any wrong intermediate, duplicate or late frame fails', () => {
  const good = (phase, eff = 'light') => ({
    phase, hasRoot: true, hasBody: true, dark: eff === 'dark', light: eff === 'light', cs: eff,
  })
  const wrongDark = (phase) => ({
    phase, hasRoot: true, hasBody: true, dark: true, light: false, cs: 'dark',
  })
  // Transient wrong-theme frame between two correct checkpoints.
  const transient = q2t.Q2T_evaluatePaint(
    [good('first-frame'), wrongDark('frame'), good('frame'), good('domcontentloaded'), good('hydrated')],
    'light', true)
  assert.equal(transient.ok, false)
  assert.ok(transient.problems.includes('paint-frame-wrong'), JSON.stringify(transient))

  // A second sample reusing an already-seen phase is still a frame.
  const duplicate = q2t.Q2T_evaluatePaint(
    [good('first-frame'), wrongDark('first-frame'), good('domcontentloaded'), good('hydrated')], 'light', true)
  assert.equal(duplicate.ok, false)
  assert.ok(duplicate.problems.includes('paint-first-frame-wrong'))

  // Wrong frame after the hydrated checkpoint is still observed.
  const late = q2t.Q2T_evaluatePaint(
    [good('first-frame'), good('domcontentloaded'), good('hydrated'), wrongDark('frame')], 'light', true)
  assert.equal(late.ok, false)
  assert.ok(late.problems.includes('paint-frame-wrong'))

  // Continuous correct frames pass.
  assert.equal(q2t.Q2T_evaluatePaint(
    [good('first-frame'), good('frame'), good('frame'), good('domcontentloaded'), good('hydrated')],
    'light', true).ok, true)
})

test('paint evaluator: appropriate final endpoint required; truncated capture fails even when final is correct', () => {
  const good = (phase, eff = 'light') => ({
    phase, hasRoot: true, hasBody: true, dark: eff === 'dark', light: eff === 'light', cs: eff,
  })
  const hydratedRun = [good('first-frame'), good('frame'), good('domcontentloaded'), good('hydrated')]
  const finalRun = [good('first-frame'), good('frame'), good('domcontentloaded'), good('final')]

  // Default and explicit hydrated endpoint.
  assert.equal(q2t.Q2T_evaluatePaint(hydratedRun, 'light', true).ok, true)
  assert.equal(q2t.Q2T_evaluatePaint(hydratedRun, 'light', true,
    { finalPhase: 'hydrated', truncated: false }).ok, true)
  // The blocked-JS 'final' endpoint is not a substitute for 'hydrated', nor vice versa.
  assert.ok(q2t.Q2T_evaluatePaint(finalRun, 'light', true)
    .problems.includes('paint-missing-hydrated'))
  assert.ok(q2t.Q2T_evaluatePaint(hydratedRun, 'light', true, { finalPhase: 'final' })
    .problems.includes('paint-missing-final'))
  assert.equal(q2t.Q2T_evaluatePaint(finalRun, 'light', true, { finalPhase: 'final' }).ok, true)

  // Truncation reported by the probe fails closed even though every frame,
  // including the hydrated endpoint, is in the right theme.
  const truncatedMeta = q2t.Q2T_evaluatePaint(hydratedRun, 'light', true,
    { finalPhase: 'hydrated', truncated: true })
  assert.equal(truncatedMeta.ok, false)
  assert.equal(truncatedMeta.reasonCode, 'paint-capture-truncated')
  assert.equal(truncatedMeta.truncated, true)

  // Truncation stamped on the final sample (as the actual init script writes
  // it at the cap) fails a bare evaluation without probe metadata.
  const stamped = [...hydratedRun.slice(0, -1), { ...good('hydrated'), truncated: true }]
  const stampedEval = q2t.Q2T_evaluatePaint(stamped, 'light', true)
  assert.equal(stampedEval.ok, false)
  assert.ok(stampedEval.problems.includes('paint-capture-truncated'), JSON.stringify(stampedEval.problems))

  // At the cap the final endpoint is still recorded and checked: a wrong
  // hydrated theme is reported alongside truncation, for both endpoints.
  const wrongHydrated = [...hydratedRun.slice(0, -1), { ...good('hydrated', 'dark'), truncated: true }]
  const wrongEval = q2t.Q2T_evaluatePaint(wrongHydrated, 'light', true, { truncated: true })
  assert.equal(wrongEval.ok, false)
  assert.ok(wrongEval.problems.includes('paint-capture-truncated'), JSON.stringify(wrongEval.problems))
  assert.ok(wrongEval.problems.includes('paint-hydrated-wrong'), JSON.stringify(wrongEval.problems))

  const wrongFinal = [...finalRun.slice(0, -1), { ...good('final', 'dark'), truncated: true }]
  const wrongFinalEval = q2t.Q2T_evaluatePaint(wrongFinal, 'light', true,
    { finalPhase: 'final', truncated: true })
  assert.ok(wrongFinalEval.problems.includes('paint-final-wrong'), JSON.stringify(wrongFinalEval.problems))
})

test('focus evaluator: good ring passes; lost focus, bad tabstop, thin/invisible/low-contrast ring fail', () => {
  const good = {
    insideGroup: true, activeMode: 'dark', checkedMode: 'dark',
    tabStops: [
      { mode: 'system', tabIndex: -1 },
      { mode: 'light', tabIndex: -1 },
      { mode: 'dark', tabIndex: 0 },
    ],
    focusVisible: true, outlineStyle: 'solid', outlineWidth: 3,
    outlineColor: 'rgb(241, 184, 117)', surfaceColor: 'rgb(20, 35, 29)',
  }
  const ok = q2t.Q2T_evaluateFocus(good)
  assert.equal(ok.ok, true, JSON.stringify(ok.problems))
  assert.ok(ok.contrast >= 3)

  assert.ok(q2t.Q2T_evaluateFocus({ ...good, insideGroup: false, activeMode: null }).problems.includes('focus-lost'))
  assert.ok(q2t.Q2T_evaluateFocus({ ...good, activeMode: 'light' }).problems.includes('focus-not-checked'))
  assert.ok(q2t.Q2T_evaluateFocus({ ...good, tabStops: good.tabStops.map((s) => ({ ...s, tabIndex: 0 })) })
    .problems.includes('focus-tabstop'))
  assert.ok(q2t.Q2T_evaluateFocus({ ...good, focusVisible: false }).problems.includes('focus-visible'))
  assert.ok(q2t.Q2T_evaluateFocus({ ...good, outlineWidth: 1 }).problems.includes('focus-outline'))
  assert.ok(q2t.Q2T_evaluateFocus({ ...good, outlineStyle: 'none' }).problems.includes('focus-outline'))
  assert.ok(q2t.Q2T_evaluateFocus({ ...good, outlineColor: 'rgb(20, 35, 29)' }).problems.includes('focus-contrast'))
  assert.ok(q2t.Q2T_evaluateFocus({ ...good, outlineColor: 'currentColor' }).problems.includes('focus-contrast'))
  // Transparent and faint-alpha outlines composite over the surface; they
  // must not be measured as opaque black (contrast 21 against white).
  const transparent = q2t.Q2T_evaluateFocus({
    ...good, outlineColor: 'rgba(0, 0, 0, 0)', surfaceColor: 'rgb(255, 255, 255)',
  })
  assert.equal(transparent.contrast, 1)
  assert.ok(transparent.problems.includes('focus-contrast'))
  const faint = q2t.Q2T_evaluateFocus({
    ...good, outlineColor: 'rgba(0, 0, 0, 0.1)', surfaceColor: 'rgb(255, 255, 255)',
  })
  assert.ok(faint.problems.includes('focus-contrast'), JSON.stringify(faint))
  const half = q2t.Q2T_evaluateFocus({
    ...good, outlineColor: 'rgba(0, 0, 0, 0.5)', surfaceColor: 'rgb(255, 255, 255)',
  })
  assert.equal(half.ok, true, JSON.stringify(half))
})

test('stored-state evaluator for the landing segment requires store/paint agreement', () => {
  const good = { attr: 'dark', stored: 'dark', cookie: 'dark', inline: 'dark', computed: 'dark' }
  assert.equal(q2t.Q2T_evaluateStored(good, { mode: 'dark', expectedEffective: 'dark' }).ok, true)
  assert.equal(q2t.Q2T_evaluateStored({ ...good, cookie: 'light' },
    { mode: 'dark', expectedEffective: 'dark' }).ok, false)
  assert.equal(q2t.Q2T_evaluateStored({ ...good, inline: 'light', computed: 'light' },
    { mode: 'dark', expectedEffective: 'dark' }).ok, false)
})

test('contrast helper matches known WCAG pairs', () => {
  assert.equal(q2t.Q2T_contrastRatio('#000000', '#ffffff'), 21)
  assert.equal(q2t.Q2T_contrastRatio('#ffffff', '#ffffff'), 1)
  assert.ok(q2t.Q2T_contrastRatio('rgb(241, 184, 117)', 'rgb(20, 35, 29)') >= 3)
  assert.ok(q2t.Q2T_contrastRatio('rgb(140, 72, 43)', 'rgb(239, 233, 219)') >= 3)
  // Alpha is composited over the backdrop, never discarded: transparent
  // paints the backdrop itself, so its contrast is 1 (not 21, not null).
  assert.equal(q2t.Q2T_contrastRatio('transparent', '#ffffff'), 1)
  assert.equal(q2t.Q2T_contrastRatio('rgba(0, 0, 0, 0)', '#ffffff'), 1)
  assert.equal(q2t.Q2T_contrastRatio('#00000000', '#ffffff'), 1)
  const faint = q2t.Q2T_contrastRatio('rgba(0, 0, 0, 0.1)', '#ffffff')
  assert.ok(faint !== null && faint < 2, `faint alpha contrast=${faint}`)
  const half = q2t.Q2T_contrastRatio('rgba(0, 0, 0, 0.5)', '#ffffff')
  assert.ok(half !== null && half >= 3 && half < 5, `half alpha contrast=${half}`)
  assert.equal(q2t.Q2T_contrastRatio('rgb(0 0 0 / 50%)', '#ffffff'), half)
  const hexHalf = q2t.Q2T_contrastRatio('#00000080', '#ffffff')
  assert.ok(hexHalf !== null && hexHalf >= 3.9 && hexHalf <= 4.1, `hex alpha contrast=${hexHalf}`)
  // A translucent backdrop is unknown behind-colour here: fail closed.
  assert.equal(q2t.Q2T_contrastRatio('#ffffff', 'rgba(0, 0, 0, 0.5)'), null)
  assert.equal(q2t.Q2T_parseRgb('rgba(0, 0, 0, 0.5)'), null)
  assert.deepEqual(q2t.Q2T_parseRgba('rgba(255, 255, 255, 0.25)'), { r: 255, g: 255, b: 255, a: 0.25 })
  assert.equal(q2t.Q2T_contrastRatio('rgba(0, 0, 0, 51)', '#ffffff'), null)
})
