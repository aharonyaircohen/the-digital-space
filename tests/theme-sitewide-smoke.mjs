import assert from 'node:assert/strict'
import vm from 'node:vm'
import { themePrePaintScript, themeStorageKey, themeCookieName } from '../app/_theme/persistence.ts'

const STORAGE = themeStorageKey
const COOKIE = themeCookieName

function extractInlineScripts(html) {
  const scripts = []
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi
  let m
  while ((m = re.exec(html))) scripts.push(m[1])
  return scripts
}

function createSandbox({ url, cookie = '', localStorageValue = null, prefersDark = false }) {
  const attrs = new Map()
  const style = { colorScheme: '' }
  const documentElement = {
    style,
    setAttribute(name, value) { attrs.set(name, String(value)) },
    removeAttribute(name) { attrs.delete(name) },
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null },
    hasAttribute(name) { return attrs.has(name) },
  }
  const storage = new Map()
  if (localStorageValue !== null) storage.set(STORAGE, localStorageValue)
  const jar = new Map()
  for (const part of cookie.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    const name = part.slice(0, eq).trim()
    if (name) jar.set(name, part.slice(eq + 1).trim())
  }
  const document = {
    documentElement,
    get cookie() { return [...jar].map(([name, value]) => `${name}=${value}`).join('; ') },
    set cookie(value) {
      const [pair, ...rest] = String(value).split(';')
      const eq = pair.indexOf('=')
      const name = pair.slice(0, eq).trim()
      const encoded = pair.slice(eq + 1).trim()
      if (/max-age=0/i.test(rest.join(';'))) jar.delete(name)
      else jar.set(name, encoded)
    },
  }
  const localStorage = {
    getItem(key) { return storage.has(key) ? storage.get(key) : null },
    setItem(key, value) { storage.set(key, String(value)) },
  }
  const matchMedia = (query) => ({
    matches: prefersDark && query === '(prefers-color-scheme: dark)',
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })
  const window = { location: new URL(url), localStorage, matchMedia, document }
  return {
    window,
    document,
    localStorage,
    documentElement,
    cookieJar: jar,
    storageMap: storage,
    run(script) { vm.runInNewContext(script, { window, document }) },
  }
}

function paintState(el) {
  return {
    light: el.hasAttribute('data-light'),
    dark: el.hasAttribute('data-dark'),
    colorScheme: el.style.colorScheme,
  }
}

async function fetchText(url, init) {
  const res = await fetch(url, { redirect: 'manual', ...init })
  const text = await res.text()
  return { res, text }
}

export async function runThemeSitewideHttpSmoke() {
  const base = process.env.PROOF_BASE_URL
  assert(base && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(new URL(base).origin),
    'PROOF_BASE_URL must be a loopback URL')

  // 1) Actual rendered non-landing route with explicit dark cookie while OS light.
  const loginUrl = new URL('/login', base).toString()
  const { res, text: html } = await fetchText(loginUrl, {
    headers: { cookie: `${COOKIE}=dark` },
  })
  assert.equal(res.status, 200, `GET /login expected 200, got ${res.status}`)
  assert.match(res.headers.get('content-type') || '', /text\/html/i, 'login should return HTML')
  assert.match(html, /<html[^>]*\blang="he"[^>]*\bdir="rtl"/i, 'full non-landing document (html lang/dir)')
  assert.match(html, /<body/i, 'full non-landing document has body')

  // The shared header renders one icon trigger; choices appear only after a click.
  assert.match(html, /<button[^>]*aria-label="ערכת צבעים"[^>]*aria-haspopup="menu"/, 'shared click-only theme trigger present')
  assert.equal((html.match(/<button[^>]*aria-label="ערכת צבעים"/g) || []).length, 1, 'one header theme trigger')
  assert.equal((html.match(/role="radiogroup"/g) || []).length, 0, 'header has no three-button pill')

  // Prepaint script is in HEAD before body.
  const headMatch = html.match(/<head[^>]*>([\s\S]*?)<\/head>/i)
  assert.ok(headMatch, 'head present')
  const head = headMatch[1]
  const bodyIndex = html.search(/<body\b/i)
  const scriptsInHead = extractInlineScripts(head)
  assert.ok(scriptsInHead.length >= 1, 'head contains inline script')
  const prepaintScript = scriptsInHead.find(s => s.includes('__tdspaceThemeRuntime') && s.includes(COOKIE))
  assert.ok(prepaintScript, 'shared theme prepaint script found in head')
  const scriptIndex = html.indexOf(prepaintScript)
  assert.ok(scriptIndex > -1 && scriptIndex < bodyIndex, 'prepaint script must appear before body')
  // static shared markers
  assert.match(prepaintScript, new RegExp(STORAGE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'script uses legacy storage key')
  assert.match(prepaintScript, new RegExp(COOKIE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'script uses cookie name')
  // Exact shared script (direct export import; no source parsing/reconstruction).
  assert.equal(prepaintScript, themePrePaintScript, 'inline head script must equal shared themePrePaintScript')

  // CSS tokens loaded (same-origin stylesheet contains token markers).
  const cssHrefs = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"|<link[^>]+href="([^"]+)"[^>]+rel="stylesheet"/gi)]
    .map(m => m[1] || m[2]).filter(Boolean)
  assert.ok(cssHrefs.length > 0, 'page includes stylesheet link')
  let sawTokens = false
  for (const href of cssHrefs.slice(0, 6)) {
    const cssUrl = new URL(href, base)
    if (cssUrl.origin !== new URL(base).origin) continue
    const { res: cssRes, text: css } = await fetchText(cssUrl.toString())
    if (cssRes.status !== 200) continue
    if (css.includes('--night') && (css.includes('--paper') || css.includes('--gold') || css.includes('--on-night'))) {
      sawTokens = true
      break
    }
  }
  assert.ok(sawTokens, 'a same-origin stylesheet contains shared theme tokens')

  // 2) Execute EXACT inline script extracted from fetched HTML.
  // Case A: cookie=dark, mocked OS light, legacy LS light => cookie authoritative, dark painted.
  const caseA = createSandbox({
    url: loginUrl,
    cookie: `${COOKIE}=dark`,
    localStorageValue: 'light',
    prefersDark: false,
  })
  caseA.run(prepaintScript)
  assert.deepEqual(paintState(caseA.documentElement), { light: false, dark: true, colorScheme: 'dark' }, 'cookie dark wins over legacy light + OS light')
  assert.equal(caseA.cookieJar.get(COOKIE), 'dark', 'cookie remains canonical raw dark')
  assert.equal(caseA.storageMap.get(STORAGE), 'dark', 'legacy LS synced to canonical raw dark')

  // Case B: system/nochoice OS fallback (no cookie, no LS) follows OS.
  const caseBLight = createSandbox({ url: loginUrl, cookie: '', localStorageValue: null, prefersDark: false })
  caseBLight.run(prepaintScript)
  assert.deepEqual(paintState(caseBLight.documentElement), { light: true, dark: false, colorScheme: 'light' }, 'no choice + OS light => light')
  assert.equal(caseBLight.cookieJar.has(COOKIE), false, 'no choice must not write cookie')
  assert.equal(caseBLight.storageMap.has(STORAGE), false, 'no choice must not write localStorage')

  const caseBDark = createSandbox({ url: loginUrl, cookie: '', localStorageValue: null, prefersDark: true })
  caseBDark.run(prepaintScript)
  assert.deepEqual(paintState(caseBDark.documentElement), { light: false, dark: true, colorScheme: 'dark' }, 'no choice + OS dark => dark')
  assert.equal(caseBDark.cookieJar.has(COOKIE), false, 'no choice must not write cookie (dark OS)')
  assert.equal(caseBDark.storageMap.has(STORAGE), false, 'no choice must not write localStorage (dark OS)')

  // Case C: system cookie follows OS (explicit system choice).
  const caseC = createSandbox({ url: loginUrl, cookie: `${COOKIE}=system`, localStorageValue: null, prefersDark: true })
  caseC.run(prepaintScript)
  assert.deepEqual(paintState(caseC.documentElement), { light: false, dark: true, colorScheme: 'dark' }, 'system cookie follows OS dark')
  assert.equal(caseC.cookieJar.get(COOKIE), 'system', 'system cookie remains raw canonical token')
  assert.equal(caseC.storageMap.get(STORAGE), 'system', 'system synced to raw canonical LS token')

  console.log('PASS theme HTTP smoke: /login non-landing HTML, prepaint in head before body, radio group, tokens CSS, cookie-over-legacy + OS fallback.')
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runThemeSitewideHttpSmoke().catch(err => {
    console.error(err.message || err)
    process.exit(1)
  })
}
