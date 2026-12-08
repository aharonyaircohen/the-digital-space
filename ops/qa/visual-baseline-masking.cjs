// One screenshot policy for every visual-baseline page. No filesystem access.
'use strict'

const MASK_COLOR = '#000000'
const PUBLIC_NAME_MARKERS = ['.guide-note strong']
const ACCOUNT_NAME_MARKERS = [
  '[data-testid="account-name-value"]', '[data-testid="account-name-input"]',
  '#account-name-input',
]

function maskingFailure() {
  return Object.assign(new Error('name-mask-unresolved'), { code: 'name-mask-unresolved' })
}

// Bounding rectangles enclose every fragment of a wrapped inline name. Regions
// outside the viewport remain valid: Playwright clips masks itself, and fullPage
// captures include names below the initial viewport. Never discard invalid boxes.
function validRegions(regions, required = false) {
  return Array.isArray(regions) && (!required || regions.length > 0) && regions.every((r) =>
    r && ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(r[key])) && r.width > 0 && r.height > 0)
}

function renderedRegions(elements) {
  return elements.filter((el) => {
    for (let ancestor = el; ancestor; ancestor = ancestor.parentElement) {
      const s = window.getComputedStyle(ancestor)
      if (ancestor.hidden || s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse') return false
    }
    return true
  }).map((el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  })
}

function nameLocators(page) {
  return [
    page.locator(PUBLIC_NAME_MARKERS.join(', ')),
    page.locator(ACCOUNT_NAME_MARKERS.join(', ')),
    // Preserve the original semantic account-name guard even without test IDs.
    page.locator('h2, p, span').filter({ hasText: /^שם$/ }).locator('xpath=following-sibling::*[1]'),
    page.locator('#learner-mobile-nav-name, [role="menuitem"][aria-disabled="true"], .MuiAvatar-root'),
  ]
}

async function captureMaskedScreenshot(page, options = {}) {
  try {
    if (!options || Object.hasOwn(options, 'path')) throw maskingFailure()
    const { fullPage = true, publicNameRequired = false, accountNameRequired = false, screenshotBytes = null } = options
    const masks = nameLocators(page)
    const inspect = async () => {
      const groups = await Promise.all(masks.map((locator) => locator.evaluateAll(renderedRegions)))
      if (!groups.every((regions) => validRegions(regions)) ||
          !validRegions(groups[0], publicNameRequired) ||
          (accountNameRequired && groups[1].length + groups[2].length === 0)) throw maskingFailure()
      return groups.flat().length
    }
    const count = await inspect()
    // Test buffers are trusted only in fixtures with no detected/required names.
    if (screenshotBytes !== null && (count || publicNameRequired || accountNameRequired)) throw maskingFailure()
    const bytes = screenshotBytes === null
      ? await page.screenshot({ fullPage, mask: masks, maskColor: MASK_COLOR, animations: 'disabled', timeout: 30000 })
      : screenshotBytes
    if (!Buffer.isBuffer(bytes) || await inspect() !== count) throw maskingFailure()
    // Live locators mask the current layout at screenshot time, not stale boxes.
    // A changed/missing marker after capture invalidates the buffer before any write.
    return { bytes, masking: { status: count ? 'masked' : 'not-needed', regions: count, color: MASK_COLOR } }
  } catch {
    // Browser errors may include DOM text. Only this typed constant leaves here.
    throw maskingFailure()
  }
}

module.exports = { MASK_COLOR, PUBLIC_NAME_MARKERS, ACCOUNT_NAME_MARKERS, validRegions, renderedRegions, captureMaskedScreenshot }
