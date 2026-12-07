// Q2B / MODE=focus-rings — self-contained, staging/localhost-only focus-ring checks.
// No packages beyond the runner's Playwright; all helpers arrive from post-deploy-qa.cjs.
'use strict'

const path = require('node:path')

const Q2B_MODE = 'focus-rings'
const Q2B_STAGING_ORIGIN = 'https://course-hub-private-preview.onrender.com'
const Q2B_LOGIN_POSTS = new Set(['/api/users/login', '/auth/test-login', '/login/test'])
// These two courses are never opened by QA. The check is applied before any GET.
const Q2B_FORBIDDEN_LESSON_PATHS = ['/learn/17530', '/learn/17532']
const Q2B_FORBIDDEN_IDS = ['17530', '17532']

function Q2B_isLoopbackOrigin(origin) {
  try {
    const u = new URL(origin)
    if (u.protocol !== 'http:') return false
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]' || u.hostname === '::1'
  } catch {
    return false
  }
}

function Q2B_isAllowedQ2Origin(origin) {
  return String(origin) === Q2B_STAGING_ORIGIN || Q2B_isLoopbackOrigin(origin)
}

function Q2B_requiresStagingTarget(target) {
  return String(target).trim().toLowerCase() === 'staging'
}

function Q2B_isForbiddenLessonPath(pathname) {
  const p = String(pathname)
  return Q2B_FORBIDDEN_LESSON_PATHS.some(prefix => p === prefix || p.startsWith(prefix + '/'))
}

/** Always build screenshot paths under OUT_DIR, never relative to the process cwd. */
function Q2B_shotPath(outDir, shotName, tag, targetId) {
  return path.join(outDir, `${shotName}-${tag}-${targetId}.png`)
}

function Q2B_isPermittedQ2Request(rawUrl, method, origin) {
  let u
  try { u = new URL(rawUrl) } catch { return false }
  if (u.origin !== origin) return false
  if (Q2B_isForbiddenLessonPath(u.pathname)) return false
  const verb = String(method || 'GET').toUpperCase()
  if (verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS') return true
  // The only write allowed anywhere in this case is the existing staging login form.
  return verb === 'POST' && Q2B_LOGIN_POSTS.has(u.pathname)
}

/**
 * Pure course picker. Works on a snapshot gathered in the page so it can be
 * unit-tested without a browser. Plain /learn/<digits> cards count, not just
 * continue links with ?lesson=; forbidden and foreign ids are dropped before GET.
 */
function Q2B_pickVideoCourse(snapshot, origin, forbiddenIds) {
  const forbidden = Array.isArray(forbiddenIds) ? forbiddenIds : []
  const idFrom = (raw) => {
    if (!raw) return null
    let u
    try { u = new URL(String(raw), snapshot.baseURI) } catch { return null }
    if (u.origin !== origin) return null
    const m = u.pathname.match(/^\/learn\/(\d+)\/?$/)
    if (!m || !m[1]) return null
    if (forbidden.includes(m[1])) return null
    return m[1]
  }
  for (const raw of snapshot.links || []) {
    let u
    try { u = new URL(String(raw), snapshot.baseURI) } catch { continue }
    if (u.origin === origin && u.searchParams.has('lesson')) {
      const id = idFrom(raw)
      if (id) return { id, source: 'lesson-link' }
    }
  }
  for (const card of snapshot.cards || []) {
    const ids = new Set()
    for (const raw of card) {
      const id = idFrom(raw)
      if (id) ids.add(id)
    }
    if (ids.size === 1) return { id: Array.from(ids)[0], source: 'video-course-card' }
  }
  return null
}

/** In-page snapshot collector for Q2B_pickVideoCourse (serialised by Playwright). */
function Q2B_discoverVideoCourse(args) {
  const snapshot = { baseURI: document.baseURI, links: [], cards: [] }
  for (const a of Array.from(document.querySelectorAll('a[href]'))) {
    snapshot.links.push(String(a.getAttribute('href') || ''))
  }
  if (document.body && typeof NodeFilter !== 'undefined') {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()
    while (node) {
      if ((node.textContent || '').includes('קורס וידאו')) {
        // Card boundary: a tight li/[role=listitem]/[role=gridcell]/article/a[href].
        // Never climb into (or past) a shared list/grid container.
        let card = node.parentElement
        let boundary = null
        for (let i = 0; i < 10 && card; i++) {
          if (card.matches('ul') || card.matches('ol') || card.matches('[role="list"]') ||
              card.matches('[role="grid"]') || card.matches('[role="listbox"]') ||
              card.matches('table') || card.matches('main') || card.matches('body')) break
          if (card.matches('li') || card.matches('[role="listitem"]') || card.matches('[role="gridcell"]')) {
            boundary = card
            break
          }
          if (card.matches('article') || card.matches('[role="article"]')) {
            const shared = card.querySelector('ul') || card.querySelector('ol') ||
              card.querySelector('[role="list"]') || card.querySelector('[role="grid"]') ||
              card.querySelector('[role="listbox"]')
            if (!shared) boundary = card
            break
          }
          if (card.matches('a[href]')) {
            boundary = card
            break
          }
          card = card.parentElement
        }
        if (boundary) {
          const links = boundary.matches('a[href]') ? [boundary] : Array.from(boundary.querySelectorAll('a[href]'))
          snapshot.cards.push(links.map(a => String(a.getAttribute('href') || '')))
        }
      }
      node = walker.nextNode()
    }
  }
  return window.Q2B_pickVideoCourse(snapshot, args.origin, args.forbiddenIds)
}

/** Geometry probe: the focused ring must not touch any neighboring control. */
function Q2B_inPageGeometry(target) {
  const cs = getComputedStyle(target)
  const expand = (parseFloat(cs.outlineWidth) || 0) + (parseFloat(cs.outlineOffset) || 0)
  const r = target.getBoundingClientRect()
  const ring = { left: r.left - expand, right: r.right + expand, top: r.top - expand, bottom: r.bottom + expand }
  const section = target.closest('#details') || document
  const neighbors = []
  for (const el of Array.from(section.querySelectorAll('a[href], button, input'))) {
    if (el === target) continue
    const s = getComputedStyle(el)
    if (el.hidden || el.disabled || s.display === 'none' || s.visibility === 'hidden') continue
    const b = el.getBoundingClientRect()
    if (b.width <= 0 || b.height <= 0) continue
    const rect = { left: b.left, right: b.right, top: b.top, bottom: b.bottom }
    const intersects = ring.left < b.right && ring.right > b.left && ring.top < b.bottom && ring.bottom > b.top
    neighbors.push({ id: el.getAttribute('data-q2b-focus-target') || el.tagName.toLowerCase(), intersects, rect })
  }
  return { expand, ring, neighbors, overlapping: neighbors.filter(n => n.intersects).map(n => n.id) }
}

/** Normalize text to meaningful letters/numbers for accessible-name comparison. */
function Q2B_normalizeMeaningfulText(text) {
  return String(text || '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Extract the accessible name from a Playwright ariaSnapshot() YAML line. */
function Q2B_accessibleNameFromSnapshot(snapshot) {
  const src = String(snapshot || '')
  for (const line of src.split('\n')) {
    // Matches: - button "Name", - link "Name":, - textbox "Name" [..]
    const m = line.match(/^\s*-\s*[a-z]+\s+"((?:[^"\\]|\\.)*)"/i)
    if (m) return m[1].replace(/\\(.)/g, '$1')
  }
  return ''
}

/**
 * A focusable control must expose a browser-computed accessible name that
 * corresponds to its visible words (decorative arrow/svg excluded by caller).
 * Returns a plain record so unit tests can assert rejection/acceptance.
 */
function Q2B_checkAccessibleName({ snapshot, visibleText, visibleParts }) {
  // Direct text/element parts reflect the separate flex lines on the play
  // control; detached clone.innerText/textContent alone merges those words.
  if (Array.isArray(visibleParts) && visibleParts.length) {
    visibleText = visibleParts.join(' ').replace(/\s+/g, ' ').trim()
  }
  const accessibleName = Q2B_accessibleNameFromSnapshot(snapshot)
  const nameNorm = Q2B_normalizeMeaningfulText(accessibleName)
  const visibleNorm = Q2B_normalizeMeaningfulText(visibleText)
  if (!nameNorm) return { ok: false, accessibleName, visibleText, nameNorm, visibleNorm, reason: 'missing-accessible-name' }
  if (!visibleNorm) return { ok: false, accessibleName, visibleText, nameNorm, visibleNorm, reason: 'missing-visible-text' }
  // Extra accessible context is allowed; every visible word must be retained.
  const ok = nameNorm.includes(visibleNorm)
  return { ok, accessibleName, visibleText, nameNorm, visibleNorm, reason: ok ? null : 'accessible-name-mismatch' }
}

/** In-page contrast probe. Kept as one function so Playwright can serialise it. */
function Q2B_inPageMeasure(root, target, expectedVar, rippleAware) {
  const styles = getComputedStyle(target)
  const ring = styles.outlineColor
  const outlineStyle = styles.outlineStyle
  const outlineWidth = parseFloat(styles.outlineWidth) || 0
  const outlineOffset = parseFloat(styles.outlineOffset) || 0
  const focusVisible = !!(target.matches && target.matches(':focus-visible'))
  const isShareAction = !!(target.matches && target.matches('.share-action'))

  const probe = document.createElement('span')
  probe.style.color = `var(${expectedVar})`
  let host = target
  try { host.appendChild(probe) } catch {
    host = target.parentElement || document.body
    host.appendChild(probe)
  }
  const expected = getComputedStyle(probe).color
  probe.remove()

  const backdrop = root === target ? (target.parentElement || target) : root
  const backdropStyle = getComputedStyle(backdrop)
  const bg = backdropStyle.backgroundImage
  const rootBackgroundColor = getComputedStyle(document.documentElement).backgroundColor
  const base = {
    ring, expected, outlineStyle, outlineWidth, outlineOffset, focusVisible, isShareAction,
    gradient: bg, gradientStops: [], exactStops: [], rootBackgroundColor,
    samples: [], min: 0, sampleCount: 0,
  }

  const colorRe = /(rgba?\([^)]*\)|#[0-9a-fA-F]{3,8})/gi
  const parseColors = (text) => {
    const out = []
    let m
    colorRe.lastIndex = 0
    while ((m = colorRe.exec(String(text)))) {
      const raw = m[1]
      if (/^rgba?\(/i.test(raw)) {
        const parts = (raw.match(/[\d.]+/g) || []).map(Number)
        if (parts.length >= 3) out.push([parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1])
      } else {
        const hex = raw.slice(1)
        if (hex.length === 8) {
          const full = hex.slice(0, 6)
          out.push([0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16))
            .concat(parseInt(hex.slice(6, 8), 16) / 255))
        } else {
          const full = hex.length === 3 ? hex.split('').map(c => c + c).join('') : hex
          out.push([0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16)).concat(1))
        }
      }
    }
    return out
  }

  const ringRgb = parseColors(ring)[0]
  if (!ringRgb) return Object.assign(base, { reason: 'unparsed-outline' })

  // The backdrop gradient is rendered on a canvas from the ELEMENT'S OWN computed CSS,
  // never from a fixture palette. Exact computed stops are kept as conservative extrema
  // because a 64px canvas sample never reaches the final endpoint.
  const parsed = parseColors(bg)
  const opaque = parsed.filter(c => c[3] >= 0.999)
  const translucent = rippleAware ? parsed.filter(c => c[3] < 0.999 && c[3] > 0) : []
  if (!opaque.length) {
    const solid = parseColors(backdropStyle.backgroundColor)[0] || parseColors(rootBackgroundColor)[0]
    if (solid) opaque.push(solid)
  }
  // No hardcoded fallback palette: an unparsed backdrop is a FAIL.
  if (!opaque.length) return Object.assign(base, { reason: 'unparsed-gradient' })

  const baseRgb = opaque.map(c => [c[0], c[1], c[2]])
  const exactStops = baseRgb.concat(translucent.map(c => [c[0], c[1], c[2]]))
  const samples = baseRgb.map(c => c.slice())

  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  const gradient = ctx.createLinearGradient(0, 0, canvas.width, canvas.height)
  const rgbText = (c) => `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`
  if (opaque.length === 1) {
    gradient.addColorStop(0, rgbText(opaque[0]))
    gradient.addColorStop(1, rgbText(opaque[0]))
  } else {
    opaque.forEach((c, i) => gradient.addColorStop(i / (opaque.length - 1), rgbText(c)))
  }
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
  const canvasSamples = []
  for (let i = 0; i < pixels.length; i += 4 * 7) canvasSamples.push([pixels[i], pixels[i + 1], pixels[i + 2]])
  for (const sample of canvasSamples) samples.push(sample)

  // Translucent ripple: composite every computed rgba() stop over every base sample.
  for (const tint of translucent) {
    for (const sample of baseRgb.concat(canvasSamples)) {
      samples.push([0, 1, 2].map(j => Math.round(sample[j] * (1 - tint[3]) + tint[j] * tint[3])))
    }
  }

  const lum = (rgb) => {
    const lin = rgb.slice(0, 3).map(v => {
      const c = v / 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
  }
  let min = Infinity
  for (const sample of samples) {
    const [lo, hi] = [lum(ringRgb), lum(sample)].sort((a, b) => a - b)
    const ratio = (hi + 0.05) / (lo + 0.05)
    if (ratio < min) min = ratio
  }
  return Object.assign(base, {
    gradientStops: opaque, exactStops, samples, sampleCount: samples.length, min,
  })
}

async function Q2B_runFocusRingsCase({ browser, installNetworkGuard, record, note, redact, screenshot,
  baseUrl, baseOrigin, outDir, target, isolated, email, password }) {
  const scope = 'q2b:focus-rings'
  const contexts = []
  let allOk = true

  const fail = (name, detail) => {
    allOk = false
    record({ scope, name, ok: false, detail: redact(detail) })
  }

  try {
    if (!Q2B_isAllowedQ2Origin(baseOrigin)) {
      if (isolated) throw new Error('Q2_ONLY=focus-rings refuses a non-staging/localhost BASE_URL')
      record({ scope, name: 'Q2B focus rings: staging/localhost only', ok: true, detail: 'skipped (BASE_URL is not staging/localhost)' })
      return true
    }
    if (isolated && !Q2B_requiresStagingTarget(target)) {
      throw new Error('Q2_ONLY=focus-rings requires TARGET=staging')
    }

    for (const vp of [
      { name: '390', width: 390, height: 844, isMobile: true, hasTouch: true },
      { name: '1280', width: 1280, height: 800, isMobile: false, hasTouch: false },
    ]) {
      for (const scheme of ['light', 'dark']) {
        const tag = `q2b-${scheme}-${vp.width}`
        const combo = `${scheme}/${vp.width}`
        const ctx = await browser.newContext({
          viewport: { width: vp.width, height: vp.height }, locale: 'he-IL',
          colorScheme: scheme, isMobile: vp.isMobile, hasTouch: vp.hasTouch, serviceWorkers: 'block',
        })
        contexts.push(ctx)
        await installNetworkGuard(ctx, scope)
        // Explicit persisted theme, in addition to the context's color scheme.
        await ctx.addInitScript((choice) => {
          try { localStorage.setItem('tdspace-preview-theme', choice) } catch {}
        }, scheme)
        await ctx.addInitScript(`window.Q2B_pickVideoCourse = ${Q2B_pickVideoCourse.toString()}`)
        await ctx.addInitScript(`window.Q2B_inPageMeasure = ${Q2B_inPageMeasure.toString()}`)
        await ctx.addInitScript(`window.Q2B_inPageGeometry = ${Q2B_inPageGeometry.toString()}`)
        // Last-added route runs first: refuse forbidden lesson paths and foreign origins BEFORE any GET.
        await ctx.route('**/*', (route) => {
          const req = route.request()
          if (!Q2B_isPermittedQ2Request(req.url(), req.method(), baseOrigin)) {
            let label = ''
            try { label = new URL(req.url()).pathname } catch { label = '[invalid-url]' }
            note(`[${scope}] Q2B guard blocked ${String(req.method()).toUpperCase()} ${label}`)
            return route.abort()
          }
          return route.fallback()
        })

        const verifyTheme = async (page, label) => {
          const actual = await page.evaluate(() => {
            const root = document.documentElement
            if (root.hasAttribute('data-light')) return 'light'
            if (root.hasAttribute('data-dark')) return 'dark'
            return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
          })
          const ok = actual === scheme
          record({ scope, name: `Q2B actual document theme ${label} (${combo})`, ok,
            detail: `expected=${scheme} actual=${actual}` })
          if (!ok) throw new Error(`${label}: document theme ${actual} != ${scheme}`)
          return actual
        }

        const measureByKeyboard = async (page, targetId, rootSelector, expectedVar, rippleAware, shotName, actualTheme) => {
          let reached = false
          for (let i = 0; i < 220; i++) {
            await page.keyboard.press('Tab')
            const active = await page.evaluate(() => document.activeElement?.getAttribute('data-q2b-focus-target') || '')
            if (active === targetId) { reached = true; break }
          }
          if (!reached) throw new Error(`keyboard could not focus ${targetId}`)
          const measured = await page.evaluate(({ rootSelector, expectedVar, rippleAware, id }) => {
            const root = document.querySelector(rootSelector)
            const el = document.querySelector(`[data-q2b-focus-target="${id}"]`)
            if (!root || !el) return { reason: 'missing-target' }
            return window.Q2B_inPageMeasure(root, el, expectedVar, rippleAware)
          }, { rootSelector, expectedVar, rippleAware, id: targetId })
          const geometry = await page.evaluate((id) => {
            const el = document.querySelector(`[data-q2b-focus-target="${id}"]`)
            return el ? window.Q2B_inPageGeometry(el) : { overlapping: ['missing-target'] }
          }, targetId)
          const targetLocator = page.locator(`[data-q2b-focus-target="${targetId}"]`)
          const accessibleSnapshot = await targetLocator.ariaSnapshot().catch(() => '')
          const visibleContent = await targetLocator.evaluate((el) => {
            const clone = el.cloneNode(true)
            clone.querySelectorAll('svg, script, style').forEach(node => node.remove())
            const parts = Array.from(clone.childNodes).map(node => node.textContent || '').filter(text => text.trim())
            return {
              visibleText: String(clone.innerText || clone.textContent || '').replace(/\s+/g, ' ').trim(),
              visibleParts: parts,
            }
          }).catch(() => ({ visibleText: '', visibleParts: [] }))
          const accessibleCheck = Q2B_checkAccessibleName({ snapshot: accessibleSnapshot, ...visibleContent })
          const accessible = accessibleCheck.accessibleName
          const ok = reached && !measured.reason && measured.focusVisible === true &&
            measured.outlineStyle !== 'none' && measured.outlineWidth >= 2 && measured.min >= 3 &&
            measured.ring.replace(/\s/g, '') === measured.expected.replace(/\s/g, '') &&
            accessibleCheck.ok &&
            // Geometry is required for share controls: the local offset:3px must keep
            // their ring clear of the adjacent share/copy controls.
            (!measured.isShareAction || (geometry.overlapping.length === 0 && measured.outlineOffset === 3))
          const shot = Q2B_shotPath(outDir, shotName, tag, targetId)
          const savedShot = await screenshot(page, shot)
          record({
            scope,
            name: `Q2B focus ring ${targetId} (${combo})`,
            ok,
            detail: `ring=${measured.ring || 'none'} expected=${measured.expected || 'none'} min=${typeof measured.min === 'number' ? measured.min.toFixed(2) : 'n/a'} samples=${measured.sampleCount || 0} name=${accessible || 'n/a'}${!accessibleCheck.ok ? ` name-reason=${accessibleCheck.reason}` : ''}${measured.reason ? ` reason=${measured.reason}` : ''}`,
            shot: savedShot,
            raw: {
              scheme, expectedTheme: scheme, actualTheme,
              width: vp.width, height: vp.height, target: baseUrl, targetId,
              focusVisible: !!measured.focusVisible, outlineStyle: measured.outlineStyle || '',
              outlineWidth: measured.outlineWidth || 0, outlineOffset: measured.outlineOffset || 0,
              isShareAction: !!measured.isShareAction, ring: measured.ring || '',
              expectedTokenColor: measured.expected || '', gradient: measured.gradient || '',
              gradientStops: measured.gradientStops || [], exactStops: measured.exactStops || [],
              rootBackgroundColor: measured.rootBackgroundColor || '',
              adjacentSamples: measured.samples || [], sampleCount: measured.sampleCount || 0,
              minRatio: typeof measured.min === 'number' ? measured.min : 0,
              ringGeometry: geometry.ring || null, expand: geometry.expand || 0,
              neighbors: geometry.neighbors || [], overlapping: geometry.overlapping || [],
              screenshot: savedShot, reason: measured.reason || null,
              accessibleName: accessible, accessibleNameSource: 'ariaSnapshot',
              accessibleSnapshot, visibleText: accessibleCheck.visibleText,
              rawVisibleText: visibleContent.visibleText, visibleParts: visibleContent.visibleParts,
              accessibleNameCheck: accessibleCheck,
            },
          })
          if (!ok) allOk = false
        }

        // ---- Public landing: every registration/share/copy control in the details section ----
        const landingPage = await ctx.newPage()
        try {
          const landing = await landingPage.goto(`${baseUrl}/courses/masa-banishima`, { waitUntil: 'load', timeout: 90000 })
          await landingPage.waitForLoadState('networkidle').catch(() => {})
          if (!landing || landing.status() !== 200) throw new Error('landing page missing')
          const details = landingPage.locator('#details')
          if (await details.count() !== 1) throw new Error('landing details section missing')
          const actualTheme = await verifyTheme(landingPage, 'landing')
          await landingPage.waitForFunction(() => {
            const copy = document.querySelector('#details [data-copy]')
            return copy && !copy.hidden
          }, null, { timeout: 15000 })
          await landingPage.evaluate(() => {
            document.querySelectorAll('#details a[href], #details button, #details input').forEach((el, i) => {
              const cs = getComputedStyle(el)
              if (el.hidden || el.disabled || cs.display === 'none' || cs.visibility === 'hidden') return
              const rect = el.getBoundingClientRect()
              if (rect.width <= 0 || rect.height <= 0) return
              let id = 'detail-control-' + i
              if (el.matches('.save-spot')) id = 'registration'
              else if (el.matches('[data-whatsapp]')) id = 'share-whatsapp'
              else if (el.matches('[data-native-share]')) id = 'share-native'
              else if (el.matches('[data-copy]')) id = 'copy'
              else if (el.matches('[data-link]')) id = 'share-field'
              el.setAttribute('data-q2b-focus-target', id)
            })
          })
          const ids = await landingPage.evaluate(() => Array.from(document.querySelectorAll('#details [data-q2b-focus-target]'))
            .map(el => el.getAttribute('data-q2b-focus-target')))
          const required = ['registration', 'share-whatsapp', 'copy']
          const missing = required.filter(id => !ids.includes(id))
          if (missing.length) throw new Error(`landing details controls missing: ${missing.join(', ')}`)
          record({ scope, name: `Q2B landing details controls discovered (${combo})`, ok: true,
            detail: `count=${ids.length} registration+share+copy=${required.length}` })
          for (const id of ids) {
            await measureByKeyboard(landingPage, id, '#details', '--focus', false,
              `q2b-focus-rings-${scheme}-${vp.width}-landing`, actualTheme)
          }
        } catch (err) {
          fail(`Q2B landing focus rings (${combo})`, err && err.message ? err.message : String(err))
        } finally {
          await landingPage.close().catch(() => {})
        }

        // ---- Signed-in learner: the inactive play button over the always-dark course art ----
        const learnPage = await ctx.newPage()
        try {
          await learnPage.goto(`${baseUrl}/login?next=/learn`, { waitUntil: 'load', timeout: 90000 })
          await learnPage.waitForLoadState('networkidle').catch(() => {})
          await learnPage.locator('input[name=email], input[type=email]').first().fill(email)
          await learnPage.locator('input[name=password], input[type=password]').first().fill(password)
          await learnPage.locator('button[type=submit]').first().click()
          await learnPage.waitForURL(u => new URL(u).pathname.startsWith('/learn'), { timeout: 90000 })
          note(`[${scope}] logged in -> ${new URL(learnPage.url()).pathname}`)

          // A fresh enrolled video card links to /learn/<id> with no ?lesson=,
          // so fall back to the card labelled "קורס וידאו" (tight card boundary).
          const picked = await learnPage.evaluate(Q2B_discoverVideoCourse, {
            origin: baseOrigin, forbiddenIds: Q2B_FORBIDDEN_IDS,
          })
          if (!picked || !/^\d+$/.test(picked.id) || Q2B_isForbiddenLessonPath(`/learn/${picked.id}`)) {
            throw new Error('video course missing from /learn')
          }
          note(`[${scope}] video course discovery via ${picked.source}`)
          const courseRes = await learnPage.goto(`${baseUrl}/learn/${picked.id}`, { waitUntil: 'load', timeout: 90000 })
          if (!courseRes || courseRes.status() !== 200) throw new Error('video course page missing')
          const actualTheme = await verifyTheme(learnPage, 'course')
          await learnPage.waitForSelector('section[aria-labelledby$="-playing"]', { timeout: 30000 })
          await learnPage.waitForFunction(() => {
            const section = document.querySelector('section[aria-labelledby$="-playing"]')
            if (!section) return false
            for (const el of Array.from(section.querySelectorAll('div'))) {
              if (!getComputedStyle(el).backgroundImage.includes('repeating-radial-gradient')) continue
              const play = el.querySelector('button')
              if (play && !play.disabled) return true
            }
            return false
          }, null, { timeout: 30000 })
          await learnPage.evaluate(() => {
            const section = document.querySelector('section[aria-labelledby$="-playing"]')
            if (!section) return
            for (const el of Array.from(section.querySelectorAll('div'))) {
              const bg = getComputedStyle(el).backgroundImage
              if (bg.includes('repeating-radial-gradient') && el.querySelector('button')) {
                const play = el.querySelector('button')
                if (!play.disabled) {
                  el.setAttribute('data-q2b-art-root', '')
                  play.setAttribute('data-q2b-focus-target', 'play')
                }
                return
              }
            }
          })
          const play = learnPage.locator('[data-q2b-focus-target="play"]')
          if (await play.count() !== 1) throw new Error('inactive play button missing')
          await measureByKeyboard(learnPage, 'play', '[data-q2b-art-root]', '--gold', true,
            `q2b-focus-rings-${scheme}-${vp.width}-course`, actualTheme)
        } catch (err) {
          fail(`Q2B play focus ring (${combo})`, err && err.message ? err.message : String(err))
        } finally {
          await learnPage.close().catch(() => {})
        }
      }
    }
    note(`[${scope}] Q2B guard: forbidden lesson paths and foreign origins were blocked before GET`)
    return allOk
  } catch (err) {
    fail('Q2B focus rings', err && err.message ? err.message : String(err))
    return false
  } finally {
    for (const ctx of contexts) await ctx.close().catch(() => {})
  }
}

module.exports = {
  Q2B_MODE,
  Q2B_STAGING_ORIGIN,
  Q2B_FORBIDDEN_IDS,
  Q2B_isLoopbackOrigin,
  Q2B_isAllowedQ2Origin,
  Q2B_requiresStagingTarget,
  Q2B_isForbiddenLessonPath,
  Q2B_isPermittedQ2Request,
  Q2B_shotPath,
  Q2B_pickVideoCourse,
  Q2B_discoverVideoCourse,
  Q2B_inPageGeometry,
  Q2B_inPageMeasure,
  Q2B_normalizeMeaningfulText,
  Q2B_accessibleNameFromSnapshot,
  Q2B_checkAccessibleName,
  Q2B_runFocusRingsCase,
}
