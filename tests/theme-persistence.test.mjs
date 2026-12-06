import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import {
  isThemeChoice,
  parseThemeChoice,
  parseThemeCookie,
  resolveEffectiveMode,
  resolveStoredChoice,
  serializeThemeCookie,
  themeCookieMaxAge,
  themeCookieName,
  themePrePaintScript,
  themeStorageKey,
} from '../app/_theme/persistence.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Minimal browser stand-in (no happy-dom dependency): just enough document,
 * cookie jar, localStorage and matchMedia for the inline head script.
 */
function createBrowser({
  url = 'http://localhost/signup',
  cookie = '',
  storage = null,
  prefersDark = false,
  blockStorage = false,
  blockCookieRead = false,
  blockCookieWrite = false,
  withMatchMedia = true,
} = {}) {
  const jar = new Map()
  for (const part of cookie.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    const name = part.slice(0, eq).trim()
    if (!name) continue
    jar.set(name, { value: part.slice(eq + 1).trim(), raw: part.trim() })
  }

  const attributes = new Map()
  const documentElement = {
    style: { colorScheme: '' },
    setAttribute(name, value) { attributes.set(name, String(value)) },
    removeAttribute(name) { attributes.delete(name) },
    getAttribute(name) { return attributes.has(name) ? attributes.get(name) : null },
    hasAttribute(name) { return attributes.has(name) },
  }
  const storageMap = new Map()
  if (storage !== null) storageMap.set(themeStorageKey, storage)
  const storageWrites = []
  const localStorage = {
    getItem(key) {
      if (blockStorage) throw new Error('storage blocked')
      return storageMap.has(key) ? storageMap.get(key) : null
    },
    setItem(key, value) {
      if (blockStorage) throw new Error('storage blocked')
      storageMap.set(key, String(value))
      storageWrites.push(String(value))
    },
  }
  const document = {
    documentElement,
    get cookie() {
      if (blockCookieRead) throw new Error('cookies blocked')
      return [...jar].map(([name, entry]) => `${name}=${entry.value}`).join('; ')
    },
    set cookie(value) {
      if (blockCookieWrite) throw new Error('cookies blocked')
      const [pair, ...attrs] = value.split(';')
      const eq = pair.indexOf('=')
      const name = pair.slice(0, eq).trim()
      const encoded = pair.slice(eq + 1).trim()
      if (/max-age=0/i.test(attrs.join(';'))) jar.delete(name)
      else jar.set(name, { value: encoded, raw: value })
    },
  }
  const listeners = []
  const storageListeners = []
  const media = {
    matches: prefersDark,
    addEventListener(type, fn) {
      assert.equal(type, 'change')
      listeners.push(fn)
    },
    addListener(fn) { listeners.push(fn) },
  }
  const window = {
    location: new URL(url),
    localStorage,
    matchMedia: withMatchMedia ? query => {
      assert.equal(query, '(prefers-color-scheme: dark)')
      return media
    } : undefined,
    addEventListener(type, fn) {
      if (type === 'storage') storageListeners.push(fn)
    },
    removeEventListener(type, fn) {
      if (type === 'storage') {
        const i = storageListeners.indexOf(fn)
        if (i >= 0) storageListeners.splice(i, 1)
      }
    },
  }
  function fireStorageEvent({ key, newValue = null, oldValue = null, storageArea = localStorage, url } = {}) {
    const event = { key, newValue, oldValue, storageArea, url }
    for (const fn of [...storageListeners]) fn(event)
  }
  return {
    jar,
    attributes,
    documentElement,
    storageMap,
    storageWrites,
    listeners,
    storageListeners,
    window,
    run(script = themePrePaintScript) { vm.runInNewContext(script, { window, document }) },
    setSystemPrefersDark(value) {
      media.matches = value
      for (const fn of [...listeners]) fn()
    },
    fireStorageEvent,
  }
}

function painted(browser) {
  return {
    light: browser.documentElement.hasAttribute('data-light'),
    dark: browser.documentElement.hasAttribute('data-dark'),
    colorScheme: browser.documentElement.style.colorScheme,
  }
}

test('storage contract keeps the legacy key and the cookie attributes', () => {
  assert.equal(themeStorageKey, 'tdspace-preview-theme')
  assert.equal(themeCookieName, 'tdspace-theme')
  assert.equal(themeCookieMaxAge, 31536000)
  for (const literal of [themeStorageKey, themeCookieName, 'Path=/', 'SameSite=Lax', '31536000', '(prefers-color-scheme: dark)']) {
    assert.ok(themePrePaintScript.includes(literal), `script must contain ${literal}`)
  }
  assert.doesNotMatch(themePrePaintScript, /process\.env|next\/headers|document\.write|innerHTML/)
})

test('validation accepts only whitelisted tokens (plain or quoted legacy)', () => {
  for (const choice of ['system', 'light', 'dark']) {
    assert.equal(isThemeChoice(choice), true)
    assert.equal(parseThemeChoice(choice), choice)
  }
  for (const invalid of ['DARK', '', 'auto', 'dark"; alert(1)//', null, undefined, 1, {}, ['dark']]) {
    assert.equal(isThemeChoice(invalid), false)
    assert.equal(parseThemeChoice(invalid), null)
  }
  assert.equal(parseThemeChoice('"dark"'), 'dark')
  assert.equal(parseThemeChoice(' "light" '), 'light')
  assert.equal(parseThemeChoice('"system"'), 'system')
  assert.equal(parseThemeChoice('"neon"'), null)
})

test('cookie parsing tolerates unrelated pairs and never accepts junk', () => {
  assert.equal(parseThemeCookie('a=1; tdspace-theme=dark; b=2'), 'dark')
  assert.equal(parseThemeCookie('tdspace-theme=%64ark'), 'dark')
  assert.equal(parseThemeCookie('tdspace-theme=system'), 'system')
  assert.equal(parseThemeCookie('tdspace-theme=neon'), null)
  assert.equal(parseThemeCookie('tdspace-theme=%ZZ'), null)
  assert.equal(parseThemeCookie('tdspace-theme=dark; tdspace-theme=light'), 'light')
  assert.equal(parseThemeCookie('tdspace-theme=dark; tdspace-theme=neon'), null)
  assert.equal(parseThemeCookie('other=1'), null)
  assert.equal(parseThemeCookie(''), null)
  assert.equal(parseThemeCookie(null), null)
})

test('cookie serialization uses the exact attributes and Secure only when asked', () => {
  assert.equal(
    serializeThemeCookie('dark'),
    'tdspace-theme=dark; Path=/; Max-Age=31536000; SameSite=Lax',
  )
  assert.equal(
    serializeThemeCookie('light', true),
    'tdspace-theme=light; Path=/; Max-Age=31536000; SameSite=Lax; Secure',
  )
  assert.equal(
    serializeThemeCookie('system', true),
    'tdspace-theme=system; Path=/; Max-Age=31536000; SameSite=Lax; Secure',
  )
  assert.equal(serializeThemeCookie('neon', true), '')
  assert.equal(serializeThemeCookie(null), '')
})

test('effective mode only consults the OS when no explicit light/dark choice exists', () => {
  assert.equal(resolveEffectiveMode('light', true), 'light')
  assert.equal(resolveEffectiveMode('dark', false), 'dark')
  assert.equal(resolveEffectiveMode('system', true), 'dark')
  assert.equal(resolveEffectiveMode('system', false), 'light')
  assert.equal(resolveEffectiveMode(null, true), 'dark')
  assert.equal(resolveEffectiveMode(undefined, false), 'light')
})

test('valid cookie is authoritative; valid legacy migrates only when cookie is absent/invalid', () => {
  assert.deepEqual(resolveStoredChoice('tdspace-theme=dark', '"light"'), { choice: 'dark', source: 'cookie' })
  assert.deepEqual(resolveStoredChoice('tdspace-theme=system', 'light'), { choice: 'system', source: 'cookie' })
  assert.deepEqual(resolveStoredChoice('tdspace-theme=neon', '"light"'), { choice: 'light', source: 'legacy' })
  assert.deepEqual(resolveStoredChoice('', '"light"'), { choice: 'light', source: 'legacy' })
  assert.deepEqual(resolveStoredChoice(null, 'system'), { choice: 'system', source: 'legacy' })
  assert.deepEqual(resolveStoredChoice('', 'neon'), { choice: null, source: null })
  assert.deepEqual(resolveStoredChoice('', ''), { choice: null, source: null })
})

test('no stored choice paints the OS synchronously and stores nothing', () => {
  const dark = createBrowser({ prefersDark: true })
  dark.run()
  assert.deepEqual(painted(dark), { light: false, dark: true, colorScheme: 'dark' })
  assert.equal(dark.jar.size, 0)
  assert.equal(dark.storageMap.size, 0)

  const light = createBrowser({ prefersDark: false })
  light.run()
  assert.deepEqual(painted(light), { light: true, dark: false, colorScheme: 'light' })
  assert.equal(light.jar.size, 0)
  assert.equal(light.storageMap.size, 0)
})

test('explicit cookie dark beats light OS and legacy light, then syncs both stores', () => {
  const browser = createBrowser({ cookie: 'tdspace-theme=dark', storage: 'light', prefersDark: false })
  browser.run()
  assert.deepEqual(painted(browser), { light: false, dark: true, colorScheme: 'dark' })
  assert.equal(browser.jar.get(themeCookieName).value, 'dark')
  assert.equal(browser.storageMap.get(themeStorageKey), 'dark')
  assert.deepEqual(browser.storageWrites, ['dark'])

  browser.setSystemPrefersDark(true)
  assert.deepEqual(painted(browser), { light: false, dark: true, colorScheme: 'dark' })
  assert.deepEqual(browser.storageWrites, ['dark'], 'OS changes must not rewrite an explicit choice')
})

test('quoted legacy values migrate to both stores when the cookie is missing or invalid', () => {
  const missingCookie = createBrowser({ storage: '"light"', prefersDark: true })
  missingCookie.run()
  assert.deepEqual(painted(missingCookie), { light: true, dark: false, colorScheme: 'light' })
  assert.equal(missingCookie.storageMap.get(themeStorageKey), 'light', 'legacy LS must be canonicalized to raw token')
  assert.equal(missingCookie.jar.get(themeCookieName).value, 'light')
  assert.match(missingCookie.jar.get(themeCookieName).raw, /; Path=\/; Max-Age=31536000; SameSite=Lax$/)
  assert.doesNotMatch(missingCookie.jar.get(themeCookieName).raw, /Secure/)

  const invalidCookie = createBrowser({ cookie: 'tdspace-theme=neon', storage: 'dark', prefersDark: false })
  invalidCookie.run()
  assert.deepEqual(painted(invalidCookie), { light: false, dark: true, colorScheme: 'dark' })
  assert.equal(invalidCookie.jar.get(themeCookieName).value, 'dark')
  assert.equal(invalidCookie.storageMap.get(themeStorageKey), 'dark')

  const quotedSystem = createBrowser({ storage: '"system"', prefersDark: true })
  quotedSystem.run()
  assert.deepEqual(painted(quotedSystem), { light: false, dark: true, colorScheme: 'dark' })
  assert.equal(quotedSystem.jar.get(themeCookieName).value, 'system')
  assert.equal(quotedSystem.storageMap.get(themeStorageKey), 'system', 'quoted system legacy must be canonicalized')
})

test('valid cookie beats conflicting quoted legacy and canonicalizes legacy storage', () => {
  const browser = createBrowser({ cookie: 'tdspace-theme=dark', storage: '"light"', prefersDark: false })
  browser.run()
  assert.deepEqual(painted(browser), { light: false, dark: true, colorScheme: 'dark' })
  assert.equal(browser.jar.get(themeCookieName).value, 'dark')
  assert.equal(browser.storageMap.get(themeStorageKey), 'dark', 'conflicting quoted legacy is canonicalized to cookie choice')
  assert.deepEqual(browser.storageWrites, ['dark'])
})

test('invalid cookie and invalid legacy keep OS and store nothing', () => {
  const browser = createBrowser({ cookie: 'tdspace-theme=neon', storage: '"bogus"', prefersDark: true })
  browser.run()
  assert.deepEqual(painted(browser), { light: false, dark: true, colorScheme: 'dark' })
  assert.equal(browser.jar.get(themeCookieName).value, 'neon')
  assert.equal(browser.storageMap.get(themeStorageKey), '"bogus"')
  assert.deepEqual(browser.storageWrites, [])
})

test('https gets Secure on written cookies, plain http does not', () => {
  const secure = createBrowser({ url: 'https://example.invalid/learn', storage: 'dark', prefersDark: false })
  secure.run()
  assert.match(secure.jar.get(themeCookieName).raw, /; SameSite=Lax; Secure$/)
  assert.equal(secure.jar.get(themeCookieName).value, 'dark')

  const plain = createBrowser({ url: 'http://example.invalid/learn', storage: 'dark', prefersDark: false })
  plain.run()
  assert.doesNotMatch(plain.jar.get(themeCookieName).raw, /Secure/)
})

test('system choice tracks OS changes without storing an implicit light/dark', () => {
  const browser = createBrowser({ cookie: 'tdspace-theme=system', storage: '"system"', prefersDark: true })
  browser.run()
  assert.deepEqual(painted(browser), { light: false, dark: true, colorScheme: 'dark' })
  assert.equal(browser.jar.get(themeCookieName).value, 'system')
  assert.equal(browser.storageMap.get(themeStorageKey), 'system', 'quoted legacy value is canonicalized to raw token')
  assert.deepEqual(browser.storageWrites, ['system'], 'quoted legacy value is canonicalized, not left quoted')

  browser.setSystemPrefersDark(false)
  assert.deepEqual(painted(browser), { light: true, dark: false, colorScheme: 'light' })
  assert.equal(browser.jar.get(themeCookieName).value, 'system')
  assert.equal(browser.storageMap.get(themeStorageKey), 'system')
  assert.deepEqual(browser.storageWrites, ['system'], 'OS changes must not rewrite an explicit system choice or store an implicit mode')
  assert.equal(browser.listeners.length, 1)

  browser.setSystemPrefersDark(true)
  assert.deepEqual(painted(browser), { light: false, dark: true, colorScheme: 'dark' })
  assert.deepEqual(browser.storageWrites, ['system'], 'no implicit light/dark stored')
})

test('implicit OS preference keeps following the OS and never persists a mode', () => {
  const browser = createBrowser({ prefersDark: true })
  browser.run()
  assert.deepEqual(painted(browser), { light: false, dark: true, colorScheme: 'dark' })
  browser.setSystemPrefersDark(false)
  assert.deepEqual(painted(browser), { light: true, dark: false, colorScheme: 'light' })
  assert.equal(browser.jar.size, 0)
  assert.equal(browser.storageMap.size, 0)
})

test('hostile cookie and storage values are ignored and never interpolated into the script', () => {
  const payload = 'dark"; document.write(\'<img src=x onerror=alert(1)>\'); //'
  for (const marker of ['alert(1)', 'document.write', '<img', '<script']) {
    assert.equal(themePrePaintScript.includes(marker), false)
  }
  const browser = createBrowser({
    cookie: `tdspace-theme=${encodeURIComponent(payload)}`,
    storage: '"<script>alert(1)</script>"',
    prefersDark: false,
  })
  browser.run()
  assert.deepEqual(painted(browser), { light: true, dark: false, colorScheme: 'light' })
  assert.deepEqual([...browser.attributes.keys()], ['data-light'])
  assert.equal(browser.jar.get(themeCookieName).value, encodeURIComponent(payload))
  assert.equal(browser.storageMap.get(themeStorageKey), '"<script>alert(1)</script>"')
  assert.deepEqual(browser.storageWrites, [])

  const cookieWins = createBrowser({ cookie: 'tdspace-theme=dark', storage: payload, prefersDark: false })
  cookieWins.run()
  assert.deepEqual(painted(cookieWins), { light: false, dark: true, colorScheme: 'dark' })
  assert.equal(cookieWins.storageMap.get(themeStorageKey), 'dark')
  assert.deepEqual([...cookieWins.attributes.keys()], ['data-dark'])
})

test('blocked storage, cookies or matchMedia cannot break pre-paint', () => {
  const blocked = createBrowser({ blockStorage: true, blockCookieWrite: true, prefersDark: true })
  blocked.run()
  assert.deepEqual(painted(blocked), { light: false, dark: true, colorScheme: 'dark' })
  blocked.setSystemPrefersDark(false)
  assert.deepEqual(painted(blocked), { light: true, dark: false, colorScheme: 'light' })

  const unreadableCookie = createBrowser({
    cookie: 'tdspace-theme=light',
    storage: 'dark',
    blockCookieRead: true,
    prefersDark: true,
  })
  unreadableCookie.run()
  assert.deepEqual(painted(unreadableCookie), { light: false, dark: true, colorScheme: 'dark' })

  const noMedia = createBrowser({ withMatchMedia: false, storage: '"dark"', prefersDark: true })
  noMedia.run()
  assert.deepEqual(painted(noMedia), { light: false, dark: true, colorScheme: 'dark' })
  assert.equal(noMedia.listeners.length, 0)
})

test('repeated script copies share one OS listener and re-apply current state', () => {
  const browser = createBrowser({ prefersDark: true })
  browser.run()
  assert.equal(browser.listeners.length, 1)
  assert.ok(browser.window.__tdspaceThemeRuntime)

  browser.jar.set(themeCookieName, { value: 'light', raw: 'tdspace-theme=light' })
  browser.run()
  assert.equal(browser.listeners.length, 1, 'layout changes must not add a second listener')
  assert.deepEqual(painted(browser), { light: true, dark: false, colorScheme: 'light' })

  browser.setSystemPrefersDark(true)
  assert.equal(browser.listeners.length, 1)
  assert.deepEqual(painted(browser), { light: true, dark: false, colorScheme: 'light' })
  assert.equal(browser.storageMap.get(themeStorageKey), 'light')
  assert.deepEqual(browser.storageWrites, ['light'])

  browser.jar.set(themeCookieName, { value: 'system', raw: 'tdspace-theme=system' })
  browser.setSystemPrefersDark(false)
  assert.deepEqual(painted(browser), { light: true, dark: false, colorScheme: 'light' })
  browser.setSystemPrefersDark(true)
  assert.deepEqual(painted(browser), { light: false, dark: true, colorScheme: 'dark' })
  assert.equal(browser.storageMap.get(themeStorageKey), 'system')
  assert.deepEqual(browser.storageWrites, ['light', 'system'])
  assert.equal(browser.listeners.length, 1)
})

test('cross-tab storage change updates a raw/non-MUI document (cookie + storage then event)', () => {
  const browser = createBrowser({ prefersDark: false })
  browser.run(themePrePaintScript)
  assert.deepEqual(painted(browser), { light: true, dark: false, colorScheme: 'light' })
  assert.equal(browser.jar.size, 0)
  assert.equal(browser.storageMap.size, 0)

  // Another same-origin tab chose dark: shared cookie/localStorage already changed, then storage event fires.
  browser.jar.set(themeCookieName, { value: 'dark', raw: `${themeCookieName}=dark` })
  browser.storageMap.set(themeStorageKey, 'dark')
  browser.fireStorageEvent({ key: themeStorageKey, newValue: 'dark', oldValue: null, url: 'http://localhost/unsubscribe?token=x' })
  assert.deepEqual(painted(browser), { light: false, dark: true, colorScheme: 'dark' })
  assert.equal(browser.jar.get(themeCookieName).value, 'dark')
  assert.equal(browser.storageMap.get(themeStorageKey), 'dark')

  // Another tab chose light.
  browser.jar.set(themeCookieName, { value: 'light', raw: `${themeCookieName}=light` })
  browser.storageMap.set(themeStorageKey, 'light')
  browser.fireStorageEvent({ key: themeStorageKey, newValue: 'light', oldValue: 'dark' })
  assert.deepEqual(painted(browser), { light: true, dark: false, colorScheme: 'light' })
  assert.equal(browser.documentElement.style.colorScheme, 'light')

  // Another tab chose system while OS is light: storage event applies system and follows current OS.
  browser.jar.set(themeCookieName, { value: 'system', raw: `${themeCookieName}=system` })
  browser.storageMap.set(themeStorageKey, 'system')
  browser.fireStorageEvent({ key: themeStorageKey, newValue: 'system', oldValue: 'light' })
  assert.deepEqual(painted(browser), { light: true, dark: false, colorScheme: 'light' })
  assert.equal(browser.jar.get(themeCookieName).value, 'system')
  assert.equal(browser.storageMap.get(themeStorageKey), 'system')

  // While system is active, OS changes must still update the raw document (native scheme follows).
  browser.setSystemPrefersDark(true)
  assert.deepEqual(painted(browser), { light: false, dark: true, colorScheme: 'dark' })
  browser.setSystemPrefersDark(false)
  assert.deepEqual(painted(browser), { light: true, dark: false, colorScheme: 'light' })
  browser.setSystemPrefersDark(true)
  assert.deepEqual(painted(browser), { light: false, dark: true, colorScheme: 'dark' })
  assert.equal(browser.jar.get(themeCookieName).value, 'system')
  assert.equal(browser.storageMap.get(themeStorageKey), 'system')
})

test('storage listener ignores irrelevant keys but reacts to theme-key clear by re-reading cookie/storage', () => {
  const browser = createBrowser({ cookie: `${themeCookieName}=dark`, storage: 'dark', prefersDark: false })
  browser.run(themePrePaintScript)
  assert.deepEqual(painted(browser), { light: false, dark: true, colorScheme: 'dark' })

  // Irrelevant key: no change.
  browser.jar.set(themeCookieName, { value: 'light', raw: `${themeCookieName}=light` })
  browser.storageMap.set(themeStorageKey, 'light')
  browser.fireStorageEvent({ key: 'some-other-key', newValue: 'x', oldValue: null })
  assert.deepEqual(painted(browser), { light: false, dark: true, colorScheme: 'dark' })

  // Undefined/missing key object should not throw or change state.
  browser.fireStorageEvent({ key: undefined })
  assert.deepEqual(painted(browser), { light: false, dark: true, colorScheme: 'dark' })

  // Relevant theme key applies the already-changed shared stores.
  browser.fireStorageEvent({ key: themeStorageKey, newValue: 'light', oldValue: 'dark' })
  assert.deepEqual(painted(browser), { light: true, dark: false, colorScheme: 'light' })

  // Clear (key === null): storage cleared but cookie remains authoritative.
  browser.jar.set(themeCookieName, { value: 'dark', raw: `${themeCookieName}=dark` })
  browser.storageMap.delete(themeStorageKey)
  browser.fireStorageEvent({ key: null, newValue: null, oldValue: null })
  assert.deepEqual(painted(browser), { light: false, dark: true, colorScheme: 'dark' })
  assert.equal(browser.jar.get(themeCookieName).value, 'dark')
  assert.equal(browser.storageMap.get(themeStorageKey), 'dark', 'clear event re-syncs canonical storage from authoritative cookie')

  // Clear where both stores are gone falls back to OS and stores nothing.
  browser.jar.delete(themeCookieName)
  browser.storageMap.delete(themeStorageKey)
  browser.fireStorageEvent({ key: null, newValue: null, oldValue: null })
  assert.deepEqual(painted(browser), { light: true, dark: false, colorScheme: 'light' })
  assert.equal(browser.jar.has(themeCookieName), false)
  assert.equal(browser.storageMap.has(themeStorageKey), false)
})

test('storage listener is singleton across repeated script execution and does not duplicate', () => {
  const browser = createBrowser({ prefersDark: false })
  browser.run(themePrePaintScript)
  assert.equal(browser.listeners.length, 1, 'one OS listener')
  assert.equal(browser.storageListeners.length, 1, 'one storage listener')

  browser.run(themePrePaintScript)
  browser.run(themePrePaintScript)
  assert.equal(browser.listeners.length, 1, 're-execution must not add OS listeners')
  assert.equal(browser.storageListeners.length, 1, 're-execution must not add storage listeners')

  // Still works after re-executions.
  browser.jar.set(themeCookieName, { value: 'dark', raw: `${themeCookieName}=dark` })
  browser.storageMap.set(themeStorageKey, 'dark')
  browser.fireStorageEvent({ key: themeStorageKey, newValue: 'dark' })
  assert.deepEqual(painted(browser), { light: false, dark: true, colorScheme: 'dark' })
})

test('storage listener failures are contained and unavailable storage APIs do not break updates', () => {
  // Missing addEventListener: script should still paint and OS follow works.
  const noAdd = createBrowser({ prefersDark: true })
  delete noAdd.window.addEventListener
  delete noAdd.window.removeEventListener
  noAdd.run(themePrePaintScript)
  assert.deepEqual(painted(noAdd), { light: false, dark: true, colorScheme: 'dark' })
  noAdd.setSystemPrefersDark(false)
  assert.deepEqual(painted(noAdd), { light: true, dark: false, colorScheme: 'light' })

  // addEventListener throws: script should still paint.
  const throwing = createBrowser({ prefersDark: false, storage: 'dark' })
  throwing.window.addEventListener = () => { throw new Error('boom') }
  throwing.run(themePrePaintScript)
  assert.deepEqual(painted(throwing), { light: false, dark: true, colorScheme: 'dark' })

  // Blocked storage but cookie changes via storage event: should still apply cookie.
  const blockedStorage = createBrowser({
    cookie: `${themeCookieName}=light`,
    prefersDark: true,
    blockStorage: true,
  })
  blockedStorage.run(themePrePaintScript)
  assert.deepEqual(painted(blockedStorage), { light: true, dark: false, colorScheme: 'light' })
  // Simulate another tab changing cookie (shared) and then storage event for theme key.
  blockedStorage.jar.set(themeCookieName, { value: 'dark', raw: `${themeCookieName}=dark` })
  blockedStorage.fireStorageEvent({ key: themeStorageKey, newValue: 'dark' })
  assert.deepEqual(painted(blockedStorage), { light: false, dark: true, colorScheme: 'dark' })
})

test('the React component only embeds the static script, with no server-only imports', () => {
  const source = readFileSync(join(root, 'app/_theme/theme-init-script.tsx'), 'utf8')
  assert.match(source, /from '\.\/persistence\.ts'/)
  assert.match(source, /dangerouslySetInnerHTML=\{\{ __html: themePrePaintScript \}\}/)
  assert.doesNotMatch(source, /next\/headers|process\.env|headers\(|cookies\(/)
})
