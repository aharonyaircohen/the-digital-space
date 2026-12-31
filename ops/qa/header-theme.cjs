'use strict'
const {decodePngRgba} = require('./visual-baseline.cjs')
const {Q2T_contrastRatio, Q2T_parseRgba} = require('./q2-theme-toggle.cjs')

// Collect geometry/colors only; never serialize a user's initials, name or photo.
async function inspectHeader(page, {signedIn, width}) {
  const state = await page.evaluate(({signedIn, width}) => {
    const header = document.querySelector('#learner-top')
    const visible = el => {
      if (!el) return false
      const r = el.getBoundingClientRect()
      for (let node = el; node; node = node.parentElement) {
        const s = getComputedStyle(node)
        if (s.display === 'none' || s.visibility !== 'visible' || Number(s.opacity) === 0) return false
      }
      return r.width > 0 && r.height > 0 && r.x >= 0 && r.right <= innerWidth && r.y >= 0
    }
    const region = el => {
      if (!visible(el)) return null
      const r = el.getBoundingClientRect(), s = getComputedStyle(el)
      return {x:r.x, y:r.y, width:r.width, height:r.height, color:s.color, background:s.backgroundColor, radius:s.borderTopLeftRadius}
    }
    const logo = header?.querySelector('#learner-brand img')
    const nav = header?.querySelector(width < 900 ? '#learner-mobile-nav-trigger' : signedIn ? '#learner-desktop-courses' : 'a[href^="/login"]')
    const theme = [...(header?.querySelectorAll('button[aria-label="ערכת צבעים"][aria-haspopup="menu"], [role="radiogroup"]') || [])].find(visible)
    const radios = [...(theme?.querySelectorAll('[role="radio"]') || [])]
    const avatar = header?.querySelector('.MuiAvatar-root')
    const account = header?.querySelector('button[aria-label]:not([aria-label="ערכת צבעים"]):not(#learner-mobile-nav-trigger), a[href^="/login"]')
    const shared = !!theme?.matches('button[aria-haspopup="menu"]')
    return {
      header: region(header), logo: region(logo), navigation: region(nav), theme: region(theme), themeRequired: width >= 900 || Boolean(theme),
      logoLoaded: Boolean(logo?.complete && logo.naturalWidth > 0),
      themeReady: width < 900 && !theme ? Boolean(nav && !nav.disabled) : theme?.matches('button[aria-haspopup="menu"]') ? !theme.disabled && theme.getAttribute('aria-expanded') !== null : radios.length === 3 && radios.every(el => !el.disabled) && radios.filter(el => el.getAttribute('aria-checked') === 'true').length === 1,
      avatar: signedIn && width >= 900 ? region(avatar) : null,
      avatarRequired: signedIn && width >= 900 && !shared,
      account: shared ? region(account) : null, accountRequired: shared && width >= 900,
    }
  }, {signedIn, width})
  const failures = headerFailures(state)
  return {state, failures}
}
function headerFailures(state) {
  const failures = []
  for (const role of ['header', 'logo', 'navigation', ...(state?.themeRequired === false ? [] : ['theme'])]) if (!state?.[role]) failures.push(`header-${role}-missing`)
  if (!state?.logoLoaded) failures.push('header-logo-unloaded')
  if (!state?.themeReady) failures.push('header-theme-unready')
  if (state?.accountRequired && !state.account) failures.push('header-account-missing')
  if (state?.avatarRequired) {
    const a = state.avatar
    if (!a) failures.push('header-avatar-missing')
    else {
      const radius = a.radius.endsWith('%') ? Number.parseFloat(a.radius) * a.width / 100 : Number.parseFloat(a.radius)
      if (!(radius >= a.width / 2) || Math.abs(a.width - a.height) > 1) failures.push('header-avatar-shape')
      const fg = Q2T_parseRgba(a.color), bg = Q2T_parseRgba(a.background)
      if (!fg || !bg || fg.a !== 1 || bg.a !== 1 || Q2T_contrastRatio(a.color, a.background) < 4.5) failures.push('header-avatar-contrast')
    }
  }
  return failures
}
function headerPixelFailures(bytes, state) {
  const png = decodePngRgba(bytes)
  if (!png.ok) return ['header-png-invalid']
  const failures = []
  for (const role of ['logo', 'navigation', ...(state.themeRequired === false ? [] : ['theme']), ...(state.avatarRequired ? ['avatar'] : []), ...(state.accountRequired ? ['account'] : [])]) {
    const r = state[role]
    if (!r) { failures.push(`header-${role}-pixels-missing`); continue }
    const colors = new Set()
    for (let y = Math.ceil(r.y + 2); y < Math.floor(r.y + r.height - 2); y++) {
      for (let x = Math.ceil(r.x + 2); x < Math.floor(r.x + r.width - 2); x++) {
        if (x < 0 || y < 0 || x >= png.width || y >= png.height) return ['header-pixels-outside-image']
        const i = (y * png.width + x) * 4
        colors.add(png.rgba.subarray(i, i + 4).toString('hex'))
      }
    }
    if (colors.size < 2) failures.push(`header-${role}-pixels-blank`)
  }
  return failures
}
module.exports = {inspectHeader, headerFailures, headerPixelFailures}
