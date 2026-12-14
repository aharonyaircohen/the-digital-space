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

function nameLocators(page, sensitiveValues = [], anonymizeAvatars = false) {
  return {
    publicName: page.locator(PUBLIC_NAME_MARKERS.join(', ')),
    accountName: page.locator(ACCOUNT_NAME_MARKERS.join(', ')),
    // Preserve the original semantic account-name guard even without test IDs.
    semanticAccountName: page.locator('h2, p, span').filter({ hasText: /^שם$/ }).locator('xpath=following-sibling::*[1]'),
    accountShell: page.locator('#learner-mobile-nav-name, [role="menuitem"][aria-disabled="true"]' + (anonymizeAvatars ? '' : ', .MuiAvatar-root')),
    // Semantic identity fields across learner and Payload screens. No route bypass.
    identityFields: page.locator('[data-field="name"], [data-field="email"], .account__name, .dashboard__label, .greeting'),
    emailText: page.locator('text=/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}/'),
    // Input values are not matched by text selectors. Mask all editable values,
    // including autofill and passwords, without inspecting or serializing them.
    editableValues: page.locator('input, textarea, [contenteditable="true"]'),
    ...Object.fromEntries(sensitiveValues.filter((value) => typeof value === 'string' && value.trim())
      .map((value, index) => ['sensitiveValue' + index, page.locator('text=' + JSON.stringify(value))])),
  }
}

// Screenshot-only CSS hides identity without replacing the circular avatar surface.
// Keep the default black-mask policy for the immutable 48-cell pixel baseline.
const ANONYMOUS_AVATAR_STYLE = `
.MuiAvatar-root { font-size: 0 !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; background-image: none !important; }
.MuiAvatar-root * { visibility: hidden !important; }
.MuiAvatar-root::before, .MuiAvatar-root::after { content: '' !important; position: absolute !important; display: block !important; background: currentColor !important; border: 0 !important; }
.MuiAvatar-root::before { width: 20% !important; height: 20% !important; left: 40% !important; top: 20% !important; border-radius: 50% !important; }
.MuiAvatar-root::after { width: 50% !important; height: 35% !important; left: 25% !important; top: 45% !important; border-radius: 50% 50% 30% 30% !important; }
`

async function captureMaskedScreenshot(page, options = {}) {
  try {
    if (!options || Object.hasOwn(options, 'path')) throw maskingFailure()
    const { fullPage = true, publicNameRequired = false, accountNameRequired = false, screenshotBytes = null, emailRequired = false, sensitiveValues = [], anonymizeAvatars = false } = options
    const locators = nameLocators(page, sensitiveValues, anonymizeAvatars)
    const masks = Object.values(locators)
    if (anonymizeAvatars && screenshotBytes !== null) throw maskingFailure()
    const inspect = async () => {
      const groups = Object.fromEntries(await Promise.all(Object.entries(locators).map(async ([name, locator]) =>
        [name, await locator.evaluateAll(renderedRegions)])))
      if (!Object.values(groups).every((regions) => validRegions(regions)) ||
          !validRegions(groups.publicName, publicNameRequired) ||
          !validRegions(groups.emailText, emailRequired) ||
          (accountNameRequired && groups.accountName.length + groups.semanticAccountName.length === 0)) throw maskingFailure()
      return Object.values(groups).flat().length
    }
    const count = await inspect()
    // Test buffers are trusted only in fixtures with no detected/required names.
    if (screenshotBytes !== null && (count || publicNameRequired || accountNameRequired || emailRequired)) throw maskingFailure()
    const bytes = screenshotBytes === null
      ? await page.screenshot({ fullPage, mask: masks, maskColor: MASK_COLOR, animations: 'disabled', timeout: 30000, ...(anonymizeAvatars ? {style: ANONYMOUS_AVATAR_STYLE} : {}) })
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
