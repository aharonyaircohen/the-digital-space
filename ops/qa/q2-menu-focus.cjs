// opencode/hy4-flash-free
// Q2-C / MODE=menu-focus: self-contained, read-only keyboard focus QA for the
// marketing landing navigation panel. Imported by post-deploy-qa.cjs.
// No extra packages, no login, no writes, no playback, no mocked QA.
'use strict'

const path = require('path')

const Q2C_MODE = 'menu-focus'
const Q2C_STAGING_ORIGIN = 'https://course-hub-private-preview.onrender.com'
const Q2C_THEME_KEY = 'tdspace-preview-theme'
const Q2C_FORBIDDEN_LEARN = /^\/learn\/(?:17530|17532)(?:\/|$)/

function Q2C_isLoopbackOrigin(origin) {
  try {
    const url = new URL(origin)
    if (url.protocol !== 'http:') return false
    return /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(url.hostname)
  } catch {
    return false
  }
}

// Only the exact staging origin or an http loopback is ever navigated to.
function Q2C_allowedOrigin(baseUrl) {
  let url
  try {
    url = new URL(baseUrl)
  } catch {
    throw new Error('Q2-C: BASE_URL is not a valid URL')
  }
  if (url.username || url.password) {
    throw new Error('Q2-C: BASE_URL must not include embedded credentials')
  }
  const origin = url.origin
  if (origin === Q2C_STAGING_ORIGIN || Q2C_isLoopbackOrigin(origin)) return origin
  throw new Error('Q2-C: BASE_URL origin must be the exact staging origin or a loopback; no prod or other remote origin')
}

function Q2C_isForbiddenLearnPath(pathname) {
  return Q2C_FORBIDDEN_LEARN.test(pathname)
}

async function Q2C_waitMenu(page, wantOpen) {
  await page.waitForFunction((open) => {
    const panel = document.getElementById('mobile-nav-panel')
    if (!panel) return false
    const isOpen = !panel.hasAttribute('hidden')
    if (isOpen !== open) return false
    if (open) {
      const active = document.activeElement
      if (!active || !panel.contains(active)) return false
      return document.body.style.overflow === 'hidden'
    }
    return document.body.style.overflow !== 'hidden'
  }, wantOpen, { timeout: 8000 })
}

async function Q2C_focusState(page) {
  return page.evaluate(() => {
    const panel = document.getElementById('mobile-nav-panel')
    const trigger = document.querySelector('button[aria-controls="mobile-nav-panel"]')
    const active = document.activeElement
    return {
      open: !!panel && !panel.hasAttribute('hidden'),
      inPanel: !!panel && !!active && panel.contains(active),
      isTrigger: !!trigger && active === trigger,
      tag: active ? active.tagName : null,
      named: active ? (active.getAttribute('aria-label') || '') : '',
      overflow: document.body.style.overflow,
    }
  })
}

async function Q2C_runMenuFocusCase({ record, note, screenshot, redact, installNetworkGuard, browser, baseUrl, outDir, target, landingPath }) {
  const scope = 'landing-nav-focus'
  const caseName = 'Q2-C landing nav keyboard focus'

  // Default mode keeps prod untouched; isolated mode is refused by the runner
  // before this helper is called (and is refused again here for defence in depth).
  if (target !== 'staging') {
    record({ scope, name: caseName, ok: true, detail: 'staging only (not run on prod)' })
    return
  }

  let allowedOrigin
  try {
    allowedOrigin = Q2C_allowedOrigin(baseUrl)
  } catch (err) {
    record({ scope, name: caseName, ok: false, detail: redact(err && err.message ? err.message : String(err)) })
    return
  }

  const contexts = []
  try {
    for (const width of [390, 1280]) {
      for (const theme of ['light', 'dark']) {
        const tag = `q2-c-${width}-${theme}`
        const label = `${caseName} ${width}px ${theme}`
        const ctx = await browser.newContext({
          viewport: { width, height: width === 390 ? 844 : 900 },
          locale: 'he-IL',
          colorScheme: theme,
          serviceWorkers: 'block',
        })
        contexts.push(ctx)
        let page = null
        try {
          // Theme choice is persisted before the app's theme init script runs.
          await ctx.addInitScript((choice) => {
            try { window.localStorage.setItem('tdspace-preview-theme', choice) } catch {}
          }, theme)
          await installNetworkGuard(ctx, `${scope}-${width}-${theme}`)
          // Per-context origin/path guard, installed after the shared guard so it
          // sees every request first: exact staging/loopback origin, GET only, and
          // never the two forbidden course paths.
          await ctx.route('**/*', (route) => {
            const req = route.request()
            let url
            try { url = new URL(req.url()) } catch { return route.abort() }
            if (url.origin !== allowedOrigin) return route.abort()
            if (Q2C_isForbiddenLearnPath(url.pathname)) return route.abort()
            if (req.method().toUpperCase() !== 'GET') return route.abort()
            return route.continue()
          })

          page = await ctx.newPage()
          const res = await page.goto(allowedOrigin + landingPath, { waitUntil: 'load', timeout: 90000 })
          if (!res || res.status() !== 200) {
            throw new Error(`landing page unavailable: status=${res ? res.status() : 'no-response'}`)
          }
          if (await page.locator('#mobile-nav-panel').count() !== 1) {
            throw new Error('landing nav panel missing')
          }

          // Prove the selected theme is actually applied in the document (not just stored).
          const actualTheme = await page.evaluate(() => {
            const root = document.documentElement
            if (root.hasAttribute('data-dark')) return 'dark'
            if (root.hasAttribute('data-light')) return 'light'
            return null
          })
          if (actualTheme !== theme) {
            throw new Error(`document theme mismatch: expected ${theme}, got ${String(actualTheme)}`)
          }

          let state
          if (width === 390) {
            const trigger = page.getByRole('button', { name: /תפריט/ })
            await trigger.waitFor({ state: 'visible', timeout: 10000 })

            // Enter opens; Escape closes and returns focus to the trigger.
            await trigger.focus()
            await page.keyboard.press('Enter')
            await Q2C_waitMenu(page, true)
            await screenshot(page, path.join(outDir, `${tag}-enter-open.png`))

            await page.keyboard.press('Escape')
            await Q2C_waitMenu(page, false)
            state = await Q2C_focusState(page)
            if (!state.isTrigger) throw new Error('Escape did not return focus to the menu trigger')

            // Space opens; Tab traversal may stay in the panel or move to the
            // trigger, but must never leave focus beneath the open panel.
            await page.keyboard.press('Space')
            await Q2C_waitMenu(page, true)
            await screenshot(page, path.join(outDir, `${tag}-space-open.png`))
            let leftByTab = false
            for (let step = 0; step < 8; step++) {
              await page.keyboard.press('Tab')
              state = await Q2C_focusState(page)
              if (state.inPanel || state.isTrigger) {
                if (!state.open) throw new Error(`Tab step ${step}: focus stayed in panel/trigger but menu closed`)
              } else {
                if (state.open) throw new Error(`Tab step ${step}: focus landed beneath the open panel`)
                leftByTab = true
                break
              }
            }
            if (!leftByTab) throw new Error('Tab traversal never produced an outside-focus transition')

            // Shift+Tab from a panel child to the trigger keeps the menu open;
            // the next Shift+Tab leaves it and closes without stealing focus.
            await trigger.focus()
            await page.keyboard.press('Enter')
            await Q2C_waitMenu(page, true)
            await page.keyboard.press('Shift+Tab')
            state = await Q2C_focusState(page)
            if (!state.isTrigger || !state.open) throw new Error('Shift+Tab from panel to trigger must keep the menu open')
            await page.keyboard.press('Shift+Tab')
            await Q2C_waitMenu(page, false)
            state = await Q2C_focusState(page)
            if (state.isTrigger || state.inPanel) throw new Error('outside focus close moved focus back into the menu')
            const leftShot = await screenshot(page, path.join(outDir, `${tag}-focus-left.png`))

            // Keyboard activation of the trigger closes and returns focus to it.
            await trigger.focus()
            await page.keyboard.press('Enter')
            await Q2C_waitMenu(page, true)
            await page.keyboard.press('Shift+Tab')
            state = await Q2C_focusState(page)
            if (!state.isTrigger || !state.open) throw new Error('trigger was not reachable by keyboard while open')
            await page.keyboard.press('Enter')
            await Q2C_waitMenu(page, false)
            state = await Q2C_focusState(page)
            if (!state.isTrigger) throw new Error('keyboard trigger close did not return focus to the trigger')

            record({
              scope,
              name: label,
              ok: true,
              detail: `theme=${theme} doc-theme=${theme} width=390 enter=ok space=ok tab=ok shift-tab=ok escape=ok trigger-close=ok`,
              shot: leftShot,
            })
          } else {
            // Full desktop: no overlay, no scroll lock, and Tab cannot open it.
            state = await Q2C_focusState(page)
            if (state.open) throw new Error('mobile panel is open at 1280px')
            if (state.overflow === 'hidden') throw new Error('body is scroll-locked at 1280px')
            for (let step = 0; step < 6; step++) {
              await page.keyboard.press('Tab')
              state = await Q2C_focusState(page)
              if (state.open || state.overflow === 'hidden') {
                throw new Error(`desktop Tab step ${step}: panel opened or body locked`)
              }
            }
            const desktopShot = await screenshot(page, path.join(outDir, `${tag}-desktop.png`))
            record({
              scope,
              name: label,
              ok: true,
              detail: `theme=${theme} doc-theme=${theme} width=1280 panel-hidden no-scroll-lock no-overlay`,
              shot: desktopShot,
            })
          }
          note(`[${scope}] ${tag}: ${width === 390 ? 'keyboard focus checks' : 'desktop checks'} completed`)
        } catch (err) {
          record({ scope, name: label, ok: false, detail: redact(err && err.message ? err.message : String(err)) })
        } finally {
          if (page) await page.close().catch(() => {})
        }
      }
    }
  } finally {
    for (const ctx of contexts) await ctx.close().catch(() => {})
  }
}

module.exports = {
  Q2C_runMenuFocusCase,
  Q2C_allowedOrigin,
  Q2C_isForbiddenLearnPath,
  Q2C_MODE,
  Q2C_STAGING_ORIGIN,
  Q2C_THEME_KEY,
}
