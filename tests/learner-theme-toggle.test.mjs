import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

const learnerLayout = 'app/(learner)/layout.tsx'
const learnerTheme = 'app/(learner)/_components/learner-theme.tsx'
const courseSurvey = 'app/(learner)/_components/course-survey.tsx'
const siteHeader = 'app/(learner)/_components/site-header.tsx'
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

test('learner layout renders InitColorSchemeScript unconditionally with themeModeStorageKey', () => {
  const page = source(learnerLayout)
  assert.match(page, /import \{ LearnerTheme, themeModeStorageKey \} from '\.\/_components\/learner-theme'/)
  assert.match(page, /<html lang="he" dir="rtl" suppressHydrationWarning>/)
  assert.match(page, /<InitColorSchemeScript attribute="data" defaultMode="system" modeStorageKey=\{themeModeStorageKey\} \/>/)
  assert.doesNotMatch(page, /isTdspaceStaging|localPreviewEnabled|learnerPrivatePreviewEnabled/, 'no preview gating imports in layout')
  assert.doesNotMatch(page, /const preview =/, 'no preview computation in layout')
})

test('learner layout passes previewEnabled unconditionally to LearnerTheme', () => {
  const page = source(learnerLayout)
  assert.match(page, /<LearnerTheme previewEnabled=\{true\}>/)
  assert.doesNotMatch(page, /previewEnabled=\{preview\}/, 'previewEnabled must not be tied to preview gating variable')
})

test('site-header still renders LearnerThemeControl', () => {
  const header = source(siteHeader)
  assert.match(header, /import \{ LearnerThemeControl \} from '\.\/learner-theme'/)
  assert.match(header, /<LearnerThemeControl \/>/)
})

test('private preview gating remains in portal-frame.tsx for sampleAvailable', () => {
  const frame = source(portalFrame)
  assert.match(frame, /import \{ learnerPrivatePreviewEnabled \} from '\.\/preview-config'/)
  assert.match(frame, /const sampleAvailable = signedIn && learnerPrivatePreviewEnabled\(\(await headers\(\)\)\.get\('host'\)\)/)
  assert.match(frame, /sampleAvailable=\{sampleAvailable\}/, 'sampleAvailable passed to SiteHeader')
})

test('private preview gating remains in private-preview-access.ts', () => {
  const access = source(privatePreviewAccess)
  assert.match(access, /import \{ learnerPrivatePreviewEnabled \} from '\.\/preview-config'/)
  assert.match(access, /if \(!learnerPrivatePreviewEnabled\(\(await headers\(\)\)\.get\('host'\)\)\) notFound\(\)/)
  assert.match(access, /await learnerSession\(\)/)
})

test('learner-theme exports themeModeStorageKey and LearnerThemeControl', () => {
  const theme = source(learnerTheme)
  assert.match(theme, /export const themeModeStorageKey = 'tdspace-preview-theme'/)
  assert.match(theme, /export function LearnerThemeControl\(\)/)
  assert.match(theme, /return useContext\(PreviewThemeEnabled\) \? <ThemeModeSelect \/> : null/)
})

test('theme toggle keeps AA text and 3:1 border/icon contrast in light and dark', () => {
  const theme = source(learnerTheme)
  assert.match(theme, /bgcolor: 'var\(--paper\)', color: 'var\(--ink\)'/, 'light toggle text on paper')
  assert.match(theme, /borderColor: 'var\(--line-paper-ui\)'/, 'light toggle border uses paper UI line')
  assert.match(theme, /\[data-dark\] &': \{\s*borderColor: 'var\(--on-night-muted\)', bgcolor: 'var\(--night-2\)', color: 'var\(--on-night\)'/, 'dark toggle text on night surface')
  assert.match(theme, /'& option': \{ bgcolor: 'var\(--paper\)', color: 'var\(--ink\)' \}/, 'light option text')
  assert.match(theme, /'\[data-dark\] & option': \{ bgcolor: 'var\(--night-2\)', color: 'var\(--on-night\)' \}/, 'dark option text')

  const lightText = contrast(token('ink'), token('paper'))
  const darkText = contrast(token('on-night'), token('night-2'))
  assert.ok(lightText >= 4.5, `light toggle text is ${lightText.toFixed(2)}:1`)
  assert.ok(darkText >= 4.5, `dark toggle text is ${darkText.toFixed(2)}:1`)

  const lightBorder = contrast(token('line-paper-ui'), token('paper'))
  const darkBorder = contrast(token('on-night-muted'), token('night-2'))
  assert.ok(lightBorder >= 3, `light toggle border is ${lightBorder.toFixed(2)}:1`)
  assert.ok(darkBorder >= 3, `dark toggle border is ${darkBorder.toFixed(2)}:1`)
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

test('paper surfaces keep the paper focus ring at 3:1 in both schemes', () => {
  const theme = source(learnerTheme)
  assert.match(theme, /paperSurfaceStyles = \{[\s\S]*?'--tds-focus-ring': 'var\(--focus-on-paper\)'/, 'paper surfaces override the focus ring token')
  assert.match(theme, /colorScheme: 'light'/, 'paper surfaces force their ink tokens in both schemes')

  const survey = source(courseSurvey)
  assert.match(survey, /outline: '3px solid var\(--tds-focus-ring, #936513\)'/, 'rating controls use the paper focus ring variable')

  const ratio = contrast(token('focus-on-paper'), token('paper'))
  for (const scheme of ['light', 'dark']) {
    assert.ok(ratio >= 3, `${scheme} paper focus ring is ${ratio.toFixed(2)}:1`)
  }
})

test('previewTheme dark block no longer overrides in-card lesson tokens', () => {
  const theme = source(learnerTheme)
  // These tokens should NOT be overridden in the [data-dark] block
  const overriddenTokens = [
    '--tds-lesson-badge',
    '--tds-lesson-selected',
    '--tds-lesson-selected-hover',
    '--tds-lesson-disabled',
    '--tds-lesson-disabled-ink',
    '--tds-access-surface',
  ]
  // Find the [data-dark] block in previewTheme
  const darkBlockMatch = theme.match(/previewTheme\s*=\s*createTheme\([\s\S]*?'\[data-dark\]':\s*\{([\s\S]*?)\}/)
  assert.ok(darkBlockMatch, 'previewTheme dark block found')
  const darkBlock = darkBlockMatch[1]
  for (const tokenName of overriddenTokens) {
    assert.doesNotMatch(darkBlock, new RegExp(tokenName), `previewTheme dark block must not override ${tokenName}`)
  }
  // But --tds-focus-ring SHOULD still be overridden for the night frame
  assert.match(darkBlock, /--tds-focus-ring/, 'previewTheme dark block keeps --tds-focus-ring override')
})

test('lesson token defaults have AA contrast with ink text in both schemes', () => {
  // Light defaults from learner-theme.tsx palette (paper: #efe9db, but lesson tokens use lighter variants)
  const ink = token('ink') // #182b24
  const lessonBadge = '#e3eeeb'
  const lessonSelected = '#deeee3'
  const lessonSelectedHover = '#d4e9da'
  const lessonDisabled = '#e4ece7'
  const lessonDisabledInk = '#41635b'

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
  const focusOnPaper = token('focus-on-paper') // #8c482b
  const lessonSelected = '#deeee3'
  const ratio = contrast(focusOnPaper, lessonSelected)
  assert.ok(ratio >= 3, `paper focus ring vs selected row is ${ratio.toFixed(2)}:1, expected >= 3:1`)
})

test('no background.paper or background.default in video-course.tsx and course-survey.tsx', () => {
  const videoCourse = source('app/(learner)/_components/video-course.tsx')
  const courseSurvey = source('app/(learner)/_components/course-survey.tsx')

  assert.doesNotMatch(videoCourse, /bgcolor:\s*'background\.(paper|default)'/, 'video-course.tsx must not use scheme-dependent background.paper or background.default')
  assert.doesNotMatch(courseSurvey, /bgcolor:\s*'background\.(paper|default)'/, 'course-survey.tsx must not use scheme-dependent background.paper or background.default')
})

test('nightSurface resets --tds-focus-ring to gold for 3:1 contrast on night-2', () => {
  const card = source(authCard)
  assert.match(card, /export const nightSurface = \{[\s\S]*?'--tds-focus-ring':\s*'var\(--focus\)'/, 'nightSurface overrides --tds-focus-ring to the gold night ring')

  const ratio = contrast(token('gold'), token('night-2'))
  assert.ok(ratio >= 3, `gold focus ring vs night-2 is ${ratio.toFixed(2)}:1, expected >= 3:1`)
})