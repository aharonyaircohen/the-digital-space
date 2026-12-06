/**
 * Theme persistence foundation (round 1 only: no layout/MUI wiring yet).
 *
 * Exported API
 *  - ThemeChoice / EffectiveMode: "system" | "light" | "dark" vs. painted "light" | "dark".
 *  - themeStorageKey / themeCookieName / themeCookieMaxAge: storage contract
 *    (legacy MUI key `tdspace-preview-theme` stays; cookie `tdspace-theme`).
 *  - isThemeChoice: strict validation of canonical tokens.
 *  - parseThemeChoice: tolerant validation (plain or JSON-quoted legacy value) -> choice or null.
 *  - parseThemeCookie: read the theme cookie from a document.cookie header.
 *  - serializeThemeCookie: build the cookie string; `Secure` only when explicitly requested.
 *  - resolveEffectiveMode: mode to paint; OS preference is used only without an explicit choice.
 *  - resolveStoredChoice: cookie wins; a valid legacy localStorage value migrates when the
 *    cookie is absent or invalid.
 *  - themePrePaintScript: self-contained synchronous <head> script for React layouts and
 *    raw HTML (unsubscribe). It never interpolates runtime/user values into its source.
 *
 * No secrets, no env access, no learner data; all values are validated against a whitelist.
 */

export type ThemeChoice = 'system' | 'light' | 'dark'
export type EffectiveMode = 'light' | 'dark'

/** Legacy MUI modeStorageKey; kept so existing learner previews keep their setting. */
export const themeStorageKey = 'tdspace-preview-theme'
export const themeCookieName = 'tdspace-theme'
export const themeCookieMaxAge = 31536000

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return value === 'system' || value === 'light' || value === 'dark'
}

/**
 * Validate a persisted token. Accepts canonical tokens and JSON-quoted persisted
 * values, but never arbitrary strings.
 */
export function parseThemeChoice(value: unknown): ThemeChoice | null {
  if (isThemeChoice(value)) return value
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (isThemeChoice(trimmed)) return trimmed
  if (trimmed.length >= 2 && trimmed.charAt(0) === '"' && trimmed.charAt(trimmed.length - 1) === '"') {
    const inner = trimmed.slice(1, -1).trim()
    if (isThemeChoice(inner)) return inner
  }
  return null
}

/** Last matching cookie wins; invalid encoded or unknown values are treated as absent. */
export function parseThemeCookie(cookieHeader: string | null | undefined): ThemeChoice | null {
  if (typeof cookieHeader !== 'string') return null
  let found: ThemeChoice | null = null
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    if (part.slice(0, eq).trim() !== themeCookieName) continue
    const raw = part.slice(eq + 1).trim()
    let decoded = raw
    try {
      decoded = decodeURIComponent(raw)
    } catch {
      found = null
      continue
    }
    found = parseThemeChoice(decoded)
  }
  return found
}

/** `Secure` is opt-in so plain-HTTP development and raw HTML pages stay working. */
export function serializeThemeCookie(choice: ThemeChoice, secure = false): string {
  if (!isThemeChoice(choice)) return ''
  return `${themeCookieName}=${choice}; Path=/; Max-Age=${themeCookieMaxAge}; SameSite=Lax${secure ? '; Secure' : ''}`
}

/** An explicit light/dark choice always beats the OS; system (or no choice) follows the OS. */
export function resolveEffectiveMode(choice: ThemeChoice | null | undefined, systemPrefersDark: boolean): EffectiveMode {
  if (choice === 'light' || choice === 'dark') return choice
  return systemPrefersDark ? 'dark' : 'light'
}

export type ThemeChoiceSource = {
  choice: ThemeChoice | null
  source: 'cookie' | 'legacy' | null
}

/** A valid cookie is authoritative; migration only happens when it is missing/invalid. */
export function resolveStoredChoice(
  cookieHeader: string | null | undefined,
  legacyValue: string | null | undefined,
): ThemeChoiceSource {
  const fromCookie = parseThemeCookie(cookieHeader)
  if (fromCookie) return { choice: fromCookie, source: 'cookie' }
  const fromLegacy = parseThemeChoice(legacyValue)
  if (fromLegacy) return { choice: fromLegacy, source: 'legacy' }
  return { choice: null, source: null }
}

/**
 * Inline head script: resolves cookie -> legacy localStorage -> OS synchronously,
 * paints `data-light`/`data-dark` plus `colorScheme`, and syncs any valid choice
 * into both stores. With no choice it paints the OS but stores nothing. OS
 * changes are handled only while the effective choice is system/implicit. A
 * same-origin storage listener re-applies when the theme key (or a storage
 * clear) changes in another tab, so raw HTML pages stay in sync without MUI.
 * Both listeners are singletons shared by every copy of this script on the page.
 * Storage/cookie/media failures are swallowed; only whitelisted literals are
 * ever written to the DOM and only constants are interpolated into this source.
 */
export const themePrePaintScript = `(function () {
  var win = window
  var doc = document
  var root = doc.documentElement
  if (!root) return
  var STORAGE = ${JSON.stringify(themeStorageKey)}
  var COOKIE = ${JSON.stringify(themeCookieName)}
  var MAX_AGE = ${themeCookieMaxAge}
  var existing = win.__tdspaceThemeRuntime
  if (existing && typeof existing.apply === 'function') {
    existing.apply()
    return
  }

  function normalize(value) {
    var raw = typeof value === 'string' ? value.trim() : ''
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw
    if (raw.charAt(0) === '"' && raw.charAt(raw.length - 1) === '"' && raw.length >= 2) {
      var inner = raw.slice(1, -1).trim()
      if (inner === 'light' || inner === 'dark' || inner === 'system') return inner
    }
    return null
  }

  function readCookie() {
    try {
      var header = doc.cookie || ''
      var parts = header.split(';')
      var found = null
      var raw = null
      for (var i = 0; i < parts.length; i++) {
        var part = parts[i]
        var eq = part.indexOf('=')
        if (eq < 0) continue
        if (part.slice(0, eq).trim() !== COOKIE) continue
        var text = part.slice(eq + 1).trim()
        try { text = decodeURIComponent(text) } catch (e) {}
        found = normalize(text)
        raw = found ? text : null
      }
      return { choice: found, raw: raw }
    } catch (e) {
      return { choice: null, raw: null }
    }
  }

  function readStorage() {
    try {
      var raw = win.localStorage && win.localStorage.getItem(STORAGE)
      return { choice: normalize(raw), raw: raw }
    } catch (e) {
      return { choice: null, raw: null }
    }
  }

  function writeCookie(value) {
    try {
      var secure = win.location && win.location.protocol === 'https:' ? '; Secure' : ''
      doc.cookie = COOKIE + '=' + value + '; Path=/; Max-Age=' + MAX_AGE + '; SameSite=Lax' + secure
    } catch (e) {}
  }

  function writeStorage(value) {
    try {
      if (win.localStorage) win.localStorage.setItem(STORAGE, value)
    } catch (e) {}
  }

  function apply() {
    var cookie = readCookie()
    var stored = readStorage()
    var choice = cookie.choice || stored.choice
    if (choice) {
      if (cookie.raw !== choice) writeCookie(choice)
      if (stored.raw !== choice) writeStorage(choice)
    }
    var mode = choice === 'dark' || choice === 'light'
      ? choice
      : (media && media.matches ? 'dark' : 'light')
    if (mode === 'dark') {
      root.removeAttribute('data-light')
      root.setAttribute('data-dark', '')
    } else {
      root.removeAttribute('data-dark')
      root.setAttribute('data-light', '')
    }
    root.style.colorScheme = mode
  }

  var media = null
  try {
    media = win.matchMedia ? win.matchMedia('(prefers-color-scheme: dark)') : null
  } catch (e) {}

  win.__tdspaceThemeRuntime = { apply: apply }

  if (media) {
    function onSystemChange() {
      var cookie = readCookie()
      var stored = readStorage()
      var choice = cookie.choice || stored.choice
      if (choice === null || choice === 'system') apply()
    }
    try {
      if (media.addEventListener) media.addEventListener('change', onSystemChange)
      else if (media.addListener) media.addListener(onSystemChange)
    } catch (e) {}
  }

  function onStorageChange(e) {
    try {
      if (!e) return
      var k = e.key
      if (k !== STORAGE && k !== null) return
      apply()
    } catch (err) {}
  }
  try {
    if (win.addEventListener) win.addEventListener('storage', onStorageChange)
  } catch (e) {}

  apply()
})();`
