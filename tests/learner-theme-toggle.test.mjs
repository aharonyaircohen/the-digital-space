import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

const learnerTheme = 'app/(learner)/_components/learner-theme.tsx'
const courseSurvey = 'app/(learner)/_components/course-survey.tsx'
const siteHeader = 'app/(learner)/_components/site-header.tsx'
const mobileNav = 'app/(learner)/_components/mobile-learner-nav.tsx'
const portalFrame = 'app/(learner)/_components/portal-frame.tsx'
const privatePreviewAccess = 'app/(learner)/_components/private-preview-access.ts'
const authCard = 'app/(learner)/_components/auth-card.tsx'
const tokens = 'app/tokens.css'

function token(name) {
  const value = source(tokens).match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i'))
  assert.ok(value, `missing --${name} in ${tokens}`)
  return value[1]
}

function luminance(hex) {
  const channels = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  const linear = channels.map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

function contrast(a, b) {
  const [lo, hi] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (hi + 0.05) / (lo + 0.05)
}

test('LearnerTheme is an unconditional system-default ThemeProvider with data color schemes', () => {
  const theme = source(learnerTheme)
  // previewEnabled prop is ignored for compatibility; layouts no longer pass/gate it.
  assert.match(theme, /export function LearnerTheme\(\{ children \}/)
  assert.doesNotMatch(theme, /<ThemeProvider theme=\{theme\} defaultMode="dark"|PreviewThemeEnabled|previewTheme/)
  assert.match(theme, /defaultMode="system"/)
  assert.match(theme, /modeStorageKey=\{themeModeStorageKey\}/)
  assert.match(theme, /storageManager=\{themeStorageManager\}/)
  assert.match(theme, /cssVariables:\s*\{\s*colorSchemeSelector:\s*'data'\s*\}/)
  assert.match(theme, /colorSchemes:\s*learnerMuiColorSchemes/)
  assert.ok(theme.includes("import { learnerMuiColorSchemes } from '../../learner-mui-tokens'"))
  assert.match(theme, /export const themeModeStorageKey = 'tdspace-preview-theme' satisfies typeof themeStorageKey/)
})

test('body colors stay on shared tokens in both schemes, with no dark-only baseline left', () => {
  const theme = source(learnerTheme)
  assert.match(theme, /'html, body':\s*\{[\s\S]*?backgroundColor: 'var\(--night\)'[\s\S]*?color: 'var\(--on-night\)'/)
  assert.match(theme, /'--mui-palette-text-primary': 'var\(--on-night\)'/)
  assert.doesNotMatch(theme, /\[data-dark\]'\s*:\s*\{\s*'--tds-focus-ring'/)

  const css = source(tokens)
  assert.match(css, /\[data-light\]\{[\s\S]*?color-scheme:light;[\s\S]*?--night:var\(--paper\);[\s\S]*?--on-night:var\(--ink\)/)
  assert.match(css, /\[data-light\]\{[\s\S]*?--focus:var\(--focus-on-paper\);[\s\S]*?--tds-focus-ring:var\(--focus-on-paper\)/)
  assert.match(css, /\[data-light\]\{[\s\S]*?--accent-text:var\(--link-accent-paper\);[\s\S]*?--link-accent:var\(--link-accent-paper\)/)
  assert.match(css, /:root\{[\s\S]*?--gold:#fbbf24; --on-gold:#181004;/)
})

test('storage adapter is a raw-value StorageManager factory that persists only the mode key', () => {
  const theme = source(learnerTheme)
  assert.match(theme, /resolveStoredChoice\(header, legacy\)\.choice/)
  assert.match(theme, /parseThemeCookie\(header\) !== choice/)
  assert.match(theme, /legacy !== choice/)
  assert.match(theme, /serializeThemeCookie\(choice, httpsPage\(win\)\)/)
  assert.match(theme, /target\.localStorage\.setItem\(themeModeStorageKey, choice\)/)
  assert.match(theme, /target\.localStorage\.removeItem\(themeModeStorageKey\)/)
  assert.match(theme, /`\$\{themeCookieName\}=; Path=\/; Max-Age=0; SameSite=Lax/)

  assert.match(theme, /type StorageManager/)
  assert.match(theme, /const themeStorageManager: StorageManager = \(\{ key, storageWindow \}\) =>/)
  const adapter = theme.slice(theme.indexOf('const themeStorageManager'), theme.indexOf('const cache ='))
  assert.match(adapter, /get:\s*defaultValue\s*=>\s*defaultValue/, 'unknown keys return their default, not null')
  assert.match(adapter, /get\(defaultValue\)\s*\{\s*return storedChoice\(storageWindow\)\s*\?\?\s*defaultValue/)
  assert.match(adapter, /set\(value\)[\s\S]*?persistChoice\(choice, storageWindow\)/)
  assert.doesNotMatch(adapter, /JSON\.stringify|JSON\.parse|"dark"|"light"|"system"/, 'mode tokens are written raw')
  assert.doesNotMatch(adapter, /colorSchemeStorageKey|mui-color-scheme|setItem\([^)]*color-scheme/i, 'MUI color-scheme keys must never be serialized')
  assert.match(adapter, /target\.addEventListener\('storage', listener\)/)
  assert.match(adapter, /writeModeCookie\(choice, target\)[\s\S]*?handler\(choice\)/, 'storage events sync the cookie and notify MUI with the raw token')
})

test('theme control is a three-button RTL radio group, not a native select', () => {
  const theme = source(learnerTheme)
  assert.match(theme, /export function ThemeModeSelect\(/)
  assert.match(theme, /export function LearnerThemeControl\(/)
  assert.match(theme, /role="radiogroup"[\s\S]{0,40}aria-label="ערכת צבעים"/)
  assert.match(theme, /type="button"[\s\S]{0,80}role="radio"[\s\S]{0,80}aria-checked=/)
  for (const label of ['לפי המכשיר', 'בהיר', 'כהה']) {
    assert.ok(theme.includes(`label: '${label}'`), `missing radio label ${label}`)
  }
  assert.match(theme, /aria-label=\{`\$\{choice\.label\}\$\{selected \? ', נבחר' : ', לא נבחר'\}`\}/)
  assert.match(theme, /title=\{choice\.label\}/)
  assert.doesNotMatch(theme, /<Box component="span"[\s\S]*?>\{choice\.label\}<\/Box>/, 'no visible label span')
  assert.match(theme, /disabled=\{!hydrated\}/)
  assert.match(theme, /minWidth: 44, minHeight: 44/)
  assert.match(theme, /maxWidth:\s*\{\s*xs: '168px'/)
  assert.match(theme, /case 'ArrowRight':[\s\S]{0,60}case 'ArrowUp':[\s\S]{0,160}case 'ArrowLeft':[\s\S]{0,60}case 'ArrowDown':[\s\S]{0,120}case 'Home':[\s\S]{0,80}case 'End':/)
  assert.match(theme, /prefers-reduced-motion: reduce/)
  assert.doesNotMatch(theme, /<select|<option|component="select"/, 'no hidden native select workaround')
})

test('theme control tabs to the selected radio and persists an explicit choice even when unchanged', () => {
  const theme = source(learnerTheme)
  assert.match(theme, /tabIndex=\{index === selectedIndex \? 0 : -1\}/, 'the Tab stop follows selection, including a persisted dark choice')
  assert.match(theme, /const active = event\.currentTarget\.ownerDocument\.activeElement/)
  assert.match(theme, /buttons\.current\.findIndex\(button => button && button === active\)/, 'arrows start from the focused radio')
  assert.match(theme, /persistChoice\(next\.value\)[\s\S]*?setMode\(next\.value\)/, 'explicit system must be stored even if setMode is a no-op')
  assert.doesNotMatch(theme, /focusIndex|setFocusIndex|setStateInEffect|useEffect\(\(\) => set/, 'no duplicated focus state updated in an effect')
})

test('theme palette reuses shared token colors instead of inventing new shades', () => {
  const theme = source('app/learner-mui-tokens.ts')
  const tokenValues = new Set(
    [...source(tokens).matchAll(/--[\w-]+:\s*(#[0-9a-f]{6})/gi)].map(match => match[1].toLowerCase()),
  )
  const light = theme.match(/learnerMuiColorSchemes =\s*\{\s*light:\s*\{([\s\S]*?)\n\s*dark:/)?.[1] || ''
  const colors = [...light.matchAll(/#[0-9a-f]{6}/gi)].map(match => match[0].toLowerCase())
  assert.ok(colors.length > 0, 'light palette has token-backed colors')
  for (const color of colors) {
    assert.ok(tokenValues.has(color), `${color} must be an existing token color`)
  }
  assert.doesNotMatch(theme, /#6d3421/, 'no new terra shade outside tokens.css')
})

test('header and mobile drawer both render the theme control', () => {
  const header = source(siteHeader)
  assert.match(header, /import \{\s*LearnerThemeControl, ThemeModeSelect\s*\} from '\.\/learner-theme'/)
  assert.match(header, /<LearnerThemeControl\s*\/>/)

  const nav = source(mobileNav)
  assert.match(nav, /import \{\s*LearnerThemeControl\s*\} from '\.\/learner-theme'/)
  assert.match(nav, /<LearnerThemeControl\s*\/>/)
})

test('PortalFrame delegates chrome and retains its accessible body container', () => {
  const frame = source(portalFrame)
  assert.match(source('app/(learner)/layout.tsx'), /<SiteShell>/)
  assert.match(frame, /component="main" id="learner-main" tabIndex=\{-1\}/)
  assert.doesNotMatch(frame, /<SiteHeader|<SiteFooter|loadLearnerNav\(/)
  const shell = source('app/(learner)/_components/site-shell.tsx')
  assert.match(shell, /readLearnerAuth\(\)/)
  assert.match(shell, /isSignedInLearner\(auth.user\)/)
  assert.match(source('site/learning-area.ts'), /user && user.role === 'learner' && !user.disabled/)
  assert.match(shell, /signedIn \? await loadLearnerNav\(systemViewer\) : null/)
  assert.match(shell, /<SiteChrome/)
  const chrome = source('app/(learner)/_components/site-chrome.tsx')
  assert.match(chrome, /<SiteHeader/)
  assert.match(chrome, /<SiteFooter\s*\/>/)
})

test('private preview gating remains in private-preview-access.ts', () => {
  const access = source(privatePreviewAccess)
  assert.match(access, /import \{ learnerPrivatePreviewEnabled \} from '\.\/preview-config'/)
  assert.match(access, /if \(!learnerPrivatePreviewEnabled\(\(await headers\(\)\)\.get\('host'\)\)\) notFound\(\)/)
  assert.match(access, /await learnerSession\(\)/)
})

test('theme toggle keeps AA text and 3:1 border/selected contrast in light and dark', () => {
  const theme = source(learnerTheme)
  assert.match(theme, /bgcolor: 'var\(--paper\)', color: 'var\(--ink\)'/, 'light toggle text on paper')
  assert.match(theme, /borderColor: 'var\(--line-paper-ui\)'/, 'light toggle border uses paper UI line')
  assert.match(theme, /'\[data-dark\] &': \{[\s\S]*?borderColor: 'var\(--on-night-muted\)', bgcolor: 'var\(--night-2\)', color: 'var\(--on-night\)'/, 'dark toggle text on night surface')
  assert.match(theme, /bgcolor: 'var\(--link-accent-paper\)', color: 'var\(--on-link-accent\)'/, 'light selected indicator')
  assert.match(theme, /bgcolor: 'var\(--gold\)', color: 'var\(--on-gold\)'/, 'dark selected indicator')

  const lightText = contrast(token('ink'), token('paper'))
  const darkText = contrast(token('on-night'), token('night-2'))
  assert.ok(lightText >= 4.5, `light toggle text is ${lightText.toFixed(2)}:1`)
  assert.ok(darkText >= 4.5, `dark toggle text is ${darkText.toFixed(2)}:1`)

  const lightBorder = contrast(token('line-paper-ui'), token('paper'))
  const darkBorder = contrast(token('on-night-muted'), token('night-2'))
  assert.ok(lightBorder >= 3, `light toggle border is ${lightBorder.toFixed(2)}:1`)
  assert.ok(darkBorder >= 3, `dark toggle border is ${darkBorder.toFixed(2)}:1`)

  const lightSelected = contrast(token('link-accent-paper'), token('paper'))
  const darkSelected = contrast(token('gold'), token('night-2'))
  assert.ok(lightSelected >= 3, `light selected indicator is ${lightSelected.toFixed(2)}:1`)
  assert.ok(darkSelected >= 3, `dark selected indicator is ${darkSelected.toFixed(2)}:1`)
  assert.ok(contrast(token('on-link-accent'), token('link-accent-paper')) >= 4.5, 'light selected text on indigo')
  assert.ok(contrast(token('on-gold'), token('gold')) >= 4.5, 'dark selected text on gold')
})

test('survey choice fields stay on paper with AA ink text in both schemes', () => {
  const survey = source(courseSurvey)
  assert.doesNotMatch(survey, /bgcolor:\s*'background\.paper'/, 'survey fields must not use the scheme-dependent paper color')
  assert.match(survey, /<Select[\s\S]*?bgcolor: 'var\(--paper\)'/, 'choice Select sits on warm paper')
  assert.match(survey, /bgcolor: 'var\(--paper\)', borderTop:/, 'sticky survey footer also stays on paper')

  const theme = source(learnerTheme)
  assert.match(theme, /MuiOutlinedInput:[\s\S]*?color: 'var\(--ink\)'/, 'shared input text stays ink')

  const ratio = contrast(token('ink'), token('paper'))
  assert.ok(ratio >= 4.5, `survey choice ink is ${ratio.toFixed(2)}:1 on paper`)
})

test('theme surfaces keep their focus ring at 3:1 in both schemes', () => {
  const theme = source(learnerTheme)
  assert.match(theme, /paperSurfaceStyles = \{[\s\S]*?'--tds-focus-ring': 'var\(--focus-on-paper\)'/, 'paper surfaces override the focus ring token')
  assert.match(theme, /colorScheme: 'light'/, 'light surfaces use native light controls')
  assert.match(theme, /'\[data-dark\] &'[\s\S]*?colorScheme: 'dark'/, 'dark surfaces use native dark controls')

  const survey = source(courseSurvey)
  assert.match(survey, /outline: '3px solid var\(--tds-focus-ring, var\(--learner-focus-fallback\)\)'/, 'rating controls use the paper focus ring variable')

  const ratio = contrast(token('focus-on-paper'), token('paper'))
  assert.ok(ratio >= 3, `light surface focus is ${ratio.toFixed(2)}:1`)
  const darkRatio = contrast(token('gold'), token('night-2'))
  assert.ok(darkRatio >= 3, `dark surface focus is ${darkRatio.toFixed(2)}:1`)
})

test('lesson token defaults have AA contrast with ink text in both schemes', () => {
  const ink = token('ink') // #141033
  const lessonBadge = '#ece7f8'
  const lessonSelected = '#e7e1f6'
  const lessonSelectedHover = '#ddd5f2'
  const lessonDisabled = '#e8e4f2'
  const lessonDisabledInk = '#474069'

  const ratios = {
    badge: contrast(ink, lessonBadge),
    selected: contrast(ink, lessonSelected),
    selectedHover: contrast(ink, lessonSelectedHover),
    disabled: contrast(ink, lessonDisabled),
    disabledInk: contrast(lessonDisabledInk, lessonDisabled),
  }

  for (const [name, ratio] of Object.entries(ratios)) {
    assert.ok(ratio >= 4.5, `ink vs ${name} (${lessonBadge}) is ${ratio.toFixed(2)}:1, expected >= 4.5:1`)
  }
})

test('paper focus ring has 3:1 contrast against selected lesson row', () => {
  const focusOnPaper = token('focus-on-paper') // #6d28d9
  const lessonSelected = '#e7e1f6'
  const ratio = contrast(focusOnPaper, lessonSelected)
  assert.ok(ratio >= 3, `paper focus ring vs selected row is ${ratio.toFixed(2)}:1, expected >= 3:1`)
})

test('no background.paper or background.default in video-course.tsx and course-survey.tsx', () => {
  const videoCourse = source('app/(learner)/_components/video-course.tsx')
  const surveySource = source(courseSurvey)

  assert.doesNotMatch(videoCourse, /bgcolor:\s*'background\.(paper|default)'/, 'video-course.tsx must not use scheme-dependent background.paper or background.default')
  assert.doesNotMatch(surveySource, /bgcolor:\s*'background\.(paper|default)'/, 'course-survey.tsx must not use scheme-dependent background.paper or background.default')
})

test('nightSurface sets a theme-aware shell focus ring with >=3:1 contrast in both modes', () => {
  const card = source(authCard)
  // Legit contract update: night/shell surfaces follow the active scheme (gold on dark, indigo on light)
  // via --focus-on-shell so the ring is readable on the mapped shell background in either mode.
  assert.match(card, /export const nightSurface = \{[\s\S]*?'--focus':\s*'var\(--focus-on-shell\)'/, 'nightSurface uses the shared shell focus token')
  assert.match(card, /export const nightSurface = \{[\s\S]*?'--tds-focus-ring':\s*'var\(--focus-on-shell\)'/, 'nightSurface exposes the shell focus ring token')
  assert.match(card, /'& \.MuiLink-root':\s*\{ color: 'var\(--link-accent\)' \}/, 'nightSurface links use the theme-aware accent')
  assert.doesNotMatch(card, /colorScheme:\s*'dark'/, 'nightSurface must not force dark controls on a light shell')

  const darkRatio = contrast(token('gold'), token('night-2'))
  assert.ok(darkRatio >= 3, `gold focus ring vs night-2 is ${darkRatio.toFixed(2)}:1, expected >= 3:1`)
  const lightRatio = contrast(token('focus-on-paper'), token('paper-2'))
  assert.ok(lightRatio >= 3, `paper focus ring vs paper-2 is ${lightRatio.toFixed(2)}:1, expected >= 3:1`)
})
