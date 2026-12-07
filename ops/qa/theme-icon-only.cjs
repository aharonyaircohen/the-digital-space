'use strict'

const GROUP = '[role="radiogroup"][aria-label="ערכת צבעים"]'
const MODES = ['system', 'light', 'dark']
const LABELS = { system: 'לפי המכשיר', light: 'בהיר', dark: 'כהה' }
const STORAGE = 'tdspace-preview-theme'
const COOKIE = 'tdspace-theme'

function isLoopbackBaseUrl(raw) {
  const u = new URL(raw)
  return (u.protocol === 'http:' || u.protocol === 'https:') && ['127.0.0.1', 'localhost', '::1'].includes(u.hostname)
}

async function visibleGroupCount(page, groupSelector = GROUP) {
  return page.evaluate((sel) => {
    return [...document.querySelectorAll(sel)].filter((g) => {
      const r = g.getBoundingClientRect()
      const s = getComputedStyle(g)
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'
    }).length
  }, groupSelector)
}

async function waitForThemeReady(page, groupSelector = GROUP) {
  await page.waitForFunction((sel) => {
    const groups = [...document.querySelectorAll(sel)].filter((g) => {
      const r = g.getBoundingClientRect()
      const s = getComputedStyle(g)
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'
    })
    if (groups.length === 0) return false
    return groups.every((g) => {
      const radios = [...g.querySelectorAll('[role="radio"]')]
      return radios.length === 3 && radios.every((r) => !r.disabled)
    })
  }, groupSelector, { timeout: 30000 })
}

async function readThemeSnapshot(page, groupSelector = GROUP) {
  return page.evaluate(({ sel, storageKey, cookieName }) => {
    const groups = [...document.querySelectorAll(sel)].filter((g) => {
      const r = g.getBoundingClientRect()
      const s = getComputedStyle(g)
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'
    })
    const cookie = document.cookie.split(';').map((p) => p.trim()).find((p) => p.startsWith(cookieName + '='))
    let stored = null
    try { stored = localStorage.getItem(storageKey) } catch {}
    return {
      attr: document.documentElement.hasAttribute('data-dark') ? 'dark' : document.documentElement.hasAttribute('data-light') ? 'light' : 'none',
      stored,
      cookie: cookie ? decodeURIComponent(cookie.slice(cookieName.length + 1)) : null,
      groups: groups.map((g) => {
        const radios = [...g.querySelectorAll('[role="radio"]')].map((r) => {
          const rect = r.getBoundingClientRect()
          const cs = getComputedStyle(r)
          return {
            mode: r.getAttribute('data-theme-mode') || r.value || '',
            checked: r.getAttribute('aria-checked') === 'true',
            ariaLabel: r.getAttribute('aria-label') || '',
            title: r.getAttribute('title') || '',
            text: (r.textContent || '').trim(),
            width: rect.width,
            height: rect.height,
            visible: rect.width > 0 && rect.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none',
            disabled: !!r.disabled,
          }
        })
        return { radios }
      }),
    }
  }, { sel: groupSelector, storageKey: STORAGE, cookieName: COOKIE })
}

function expectedName(mode, selectedMode) {
  return `${LABELS[mode]}${mode === selectedMode ? ', נבחר' : ', לא נבחר'}`
}

function expectedAttr(mode, systemEffective) {
  if (mode !== 'system') return mode
  if (systemEffective !== 'light' && systemEffective !== 'dark') {
    throw new Error(`systemEffective must be light or dark when mode is system (got ${String(systemEffective)})`)
  }
  return systemEffective
}

function assertSnapshot(snapshot, mode, context, systemEffective) {
  const problems = []
  const wantAttr = expectedAttr(mode, systemEffective)
  if (snapshot.attr !== wantAttr) problems.push(`${context}: attr=${snapshot.attr} expected=${wantAttr}`)
  if (snapshot.stored !== mode) problems.push(`${context}: stored=${snapshot.stored} expected=${mode}`)
  if (snapshot.cookie !== mode) problems.push(`${context}: cookie=${snapshot.cookie} expected=${mode}`)
  if (!snapshot.groups.length) problems.push(`${context}: no visible group`)
  for (const [gi, group] of snapshot.groups.entries()) {
    const order = group.radios.map((r) => r.mode)
    if (order.length !== MODES.length || order.some((m, i) => m !== MODES[i])) {
      problems.push(`${context}: group[${gi}] order=${order.join(',')} expected=${MODES.join(',')}`)
    }
    const checkedModes = group.radios.filter((r) => r.checked).map((r) => r.mode)
    if (checkedModes.length !== 1 || checkedModes[0] !== mode) {
      problems.push(`${context}: group[${gi}] checked=${checkedModes.join(',') || 'none'} expected=${mode}`)
    }
    for (const radio of group.radios) {
      if (!MODES.includes(radio.mode)) problems.push(`${context}: group[${gi}] unknown mode ${radio.mode}`)
      if (radio.disabled) problems.push(`${context}: group[${gi}] ${radio.mode} disabled`)
      if (!radio.visible) problems.push(`${context}: group[${gi}] ${radio.mode} not visible`)
      if (radio.checked !== (radio.mode === mode)) problems.push(`${context}: group[${gi}] ${radio.mode} checked=${radio.checked}`)
      const name = expectedName(radio.mode, mode)
      if (radio.ariaLabel !== name) problems.push(`${context}: group[${gi}] ${radio.mode} aria-label=${radio.ariaLabel}`)
      if (radio.title !== LABELS[radio.mode]) problems.push(`${context}: group[${gi}] ${radio.mode} title=${radio.title}`)
      if (radio.text !== '') problems.push(`${context}: group[${gi}] ${radio.mode} text=${JSON.stringify(radio.text)}`)
      if (radio.width < 44 || radio.height < 44) problems.push(`${context}: group[${gi}] ${radio.mode} size=${radio.width}x${radio.height}`)
    }
  }
  return problems
}

async function assertMode(page, mode, context, groupSelector = GROUP) {
  await page.waitForFunction(({ sel, mode: expected, labels, storageKey, cookieName, modes }) => {
    const root = document.documentElement
    const attr = root.hasAttribute('data-dark') ? 'dark' : root.hasAttribute('data-light') ? 'light' : 'none'
    const expectedAttr = expected === 'system'
      ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : expected
    if (attr !== expectedAttr) return false
    let stored = null
    try { stored = localStorage.getItem(storageKey) } catch { return false }
    if (stored !== expected) return false
    const cookie = document.cookie.split(';').map((p) => p.trim()).find((p) => p.startsWith(cookieName + '='))
    const cookieVal = cookie ? decodeURIComponent(cookie.slice(cookieName.length + 1)) : null
    if (cookieVal !== expected) return false
    const groups = [...document.querySelectorAll(sel)].filter((g) => {
      const r = g.getBoundingClientRect()
      const s = getComputedStyle(g)
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'
    })
    if (groups.length === 0) return false
    return groups.every((g) => {
      const radios = [...g.querySelectorAll('[role="radio"]')]
      if (radios.length !== modes.length) return false
      const order = radios.map((r) => r.getAttribute('data-theme-mode') || r.value || '')
      if (order.some((m, i) => m !== modes[i])) return false
      const checked = radios.filter((r) => r.getAttribute('aria-checked') === 'true')
      if (checked.length !== 1) return false
      return radios.every((r) => {
        const m = r.getAttribute('data-theme-mode') || r.value || ''
        if (!labels[m]) return false
        const isChecked = r.getAttribute('aria-checked') === 'true'
        const rect = r.getBoundingClientRect()
        const name = `${labels[m]}${m === expected ? ', נבחר' : ', לא נבחר'}`
        return !r.disabled
          && isChecked === (m === expected)
          && (r.getAttribute('aria-label') || '') === name
          && (r.getAttribute('title') || '') === labels[m]
          && (r.textContent || '').trim() === ''
          && rect.width >= 44 && rect.height >= 44
      })
    })
  }, { sel: groupSelector, mode, labels: LABELS, storageKey: STORAGE, cookieName: COOKIE, modes: MODES }, { timeout: 30000 })
  const snapshot = await readThemeSnapshot(page, groupSelector)
  const systemEffective = mode === 'system'
    ? await page.evaluate(() => (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
    : undefined
  const problems = assertSnapshot(snapshot, mode, context, systemEffective)
  if (problems.length) throw new Error(problems.join('; '))
  return snapshot
}

async function clickMode(page, mode, groupSelector = GROUP) {
  const locator = page.locator(`${groupSelector}:visible [role="radio"][data-theme-mode="${mode}"]`).first()
  await locator.waitFor({ state: 'visible', timeout: 30000 })
  await locator.click()
}

async function runThemeIconOnly({ page, afterReload, groupSelector = GROUP, modes = MODES }) {
  await waitForThemeReady(page, groupSelector)
  const initial = await readThemeSnapshot(page, groupSelector)
  for (const [gi, group] of initial.groups.entries()) {
    const order = group.radios.map((r) => r.mode)
    if (order.length !== MODES.length || order.some((m, i) => m !== MODES[i])) {
      throw new Error(`initial group[${gi}] order=${order.join(',')} expected=${MODES.join(',')}`)
    }
    const checked = group.radios.filter((r) => r.checked).map((r) => r.mode)
    if (checked.length !== 1) {
      throw new Error(`initial group[${gi}] checked=${checked.join(',') || 'none'} expected exactly one`)
    }
  }
  const checkedMode = initial.groups[0]?.radios.find((r) => r.checked)?.mode
  const original = MODES.includes(checkedMode) ? checkedMode : 'system'
  let primaryError
  try {
    for (const mode of modes) {
      await clickMode(page, mode, groupSelector)
      await assertMode(page, mode, `after-click-${mode}`, groupSelector)
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 })
      if (afterReload) await afterReload(mode)
      await waitForThemeReady(page, groupSelector)
      await assertMode(page, mode, `after-reload-${mode}`, groupSelector)
    }
    return { ok: true, original, final: modes[modes.length - 1] }
  } catch (err) {
    primaryError = err
    throw err
  } finally {
    try {
      await clickMode(page, original, groupSelector)
      await assertMode(page, original, `restore-${original}`, groupSelector)
    } catch (restoreErr) {
      if (primaryError) throw primaryError
      throw restoreErr
    }
  }
}

module.exports = {
  COOKIE,
  GROUP,
  LABELS,
  MODES,
  STORAGE,
  assertMode,
  assertSnapshot,
  clickMode,
  expectedAttr,
  expectedName,
  isLoopbackBaseUrl,
  readThemeSnapshot,
  runThemeIconOnly,
  visibleGroupCount,
  waitForThemeReady,
}
