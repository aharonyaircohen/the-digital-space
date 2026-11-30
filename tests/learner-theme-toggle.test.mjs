import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

const learnerLayout = 'app/(learner)/layout.tsx'
const learnerTheme = 'app/(learner)/_components/learner-theme.tsx'
const siteHeader = 'app/(learner)/_components/site-header.tsx'
const portalFrame = 'app/(learner)/_components/portal-frame.tsx'
const privatePreviewAccess = 'app/(learner)/_components/private-preview-access.ts'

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