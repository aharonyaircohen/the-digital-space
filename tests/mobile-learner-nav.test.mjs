import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { avatarInitials, breakpointDismissalFocusTarget, displayName, isCurrentCourse, isCurrentCoursesHome, learnerBrandId, learnerDesktopCoursesId, moveFocusAfterBreakpointDismissal } from '../app/(learner)/_components/learner-nav-identity.ts'

const navSource = readFileSync(new URL('../app/(learner)/_components/mobile-learner-nav.tsx', import.meta.url), 'utf8')

test('the mobile nav scroll container pads all sides for the focus ring', () => {
  const start = navSource.indexOf('<Stack component="nav"')
  assert.ok(start >= 0, 'nav scroll Stack is present')
  const sxStart = navSource.indexOf('sx={{', start)
  const sxEnd = navSource.indexOf('}}>', sxStart)
  const sx = navSource.slice(sxStart, sxEnd)
  assert.match(sx, /overflowY:\s*'auto'/, 'nav is the scroll container')
  const padding = sx.match(/\bp:\s*(?:'(\d+(?:\.\d+)?)px'|(\d+(?:\.\d+)?))/)
  assert.ok(padding, 'nav sx declares padding on every side')
  // MUI's default spacing unit is 8px; an explicit px value is used as-is.
  const px = padding[1] ? Number(padding[1]) : Number(padding[2]) * 8
  assert.ok(px >= 6, `nav padding must clear the 3px outline + 3px offset, got ${px}px`)
})

test('the nav reserves block scroll space so Tab-scrolled rings stay inside the clip', () => {
  const start = navSource.indexOf('<Stack component="nav"')
  assert.ok(start >= 0, 'nav scroll Stack is present')
  const sxStart = navSource.indexOf('sx={{', start)
  const sxEnd = navSource.indexOf('}}>', sxStart)
  const sx = navSource.slice(sxStart, sxEnd)
  for (const property of ['scrollPaddingBlock', 'scrollMarginBlock']) {
    const match = sx.match(new RegExp(`${property}:\\s*(?:'(\\d+(?:\\.\\d+)?)px'|(\\d+(?:\\.\\d+)?))`))
    assert.ok(match, `nav sx declares ${property}`)
    // MUI's default spacing unit is 8px; an explicit px value is used as-is.
    const px = match[1] ? Number(match[1]) : Number(match[2]) * 8
    assert.ok(px >= 8, `${property} must clear the 3px outline + 3px offset with margin, got ${px}px`)
  }
})

test('displayName uses the trimmed name when present', () => {
  assert.equal(displayName({ name: '  אהרן כהן  ', email: 'learner@example.com' }), 'אהרן כהן')
  assert.equal(displayName({ name: '  milga  ', email: 'learner@example.com' }), 'milga')
})

test('displayName falls back to the email local part', () => {
  assert.equal(displayName({ name: '   ', email: ' learner@example.com ' }), 'learner')
  assert.equal(displayName({ email: 'ron.coen@gmail.com' }), 'ron.coen')
  assert.equal(displayName({ name: null, email: 'example@sample.test' }), 'example')
})

test('displayName handles missing local parts and empty input', () => {
  assert.equal(displayName({ name: '', email: '@example.com' }), '@example.com')
  assert.equal(displayName({ email: 'example.com' }), 'example.com')
  assert.equal(displayName({}), '')
  assert.equal(displayName({ name: '  ', email: '  ' }), '')
})

test('avatarInitials takes the first code point of the display name', () => {
  assert.equal(avatarInitials({ name: 'אהרן כהן' }), 'א')
  assert.equal(avatarInitials({ name: 'milga' }), 'M')
  assert.equal(avatarInitials({ email: 'ron.coen@gmail.com' }), 'R')
  assert.equal(avatarInitials({}), '?')
})

test('isCurrentCourse matches only the course page and its lessons', () => {
  assert.equal(isCurrentCourse('/learn/5', 5), true)
  assert.equal(isCurrentCourse('/learn/5/12', 5), true)
  assert.equal(isCurrentCourse('/learn/52', 5), false)
  assert.equal(isCurrentCourse('/learn', 5), false)
  assert.equal(isCurrentCourse('/learn/preview', 5), false)
  assert.equal(isCurrentCourse('/learn/1', 12), false)
})

test('isCurrentCoursesHome is exact', () => {
  assert.equal(isCurrentCoursesHome('/learn'), true)
  assert.equal(isCurrentCoursesHome('/learn/5'), false)
  assert.equal(isCurrentCoursesHome('/learn/preview'), false)
})

function fakeFocusRoot(ids) {
  const focused = []
  const elements = new Map(ids.map(id => [id, { focus() { focused.push(id) } }]))
  return { focused, getElementById: id => elements.get(id) ?? null }
}

test('breakpoint dismissal prefers the desktop courses link', () => {
  const root = fakeFocusRoot([learnerDesktopCoursesId, learnerBrandId])
  assert.equal(breakpointDismissalFocusTarget(root), root.getElementById(learnerDesktopCoursesId))
  moveFocusAfterBreakpointDismissal(root)
  assert.deepEqual(root.focused, [learnerDesktopCoursesId])
})

test('breakpoint dismissal falls back to the brand link', () => {
  const root = fakeFocusRoot([learnerBrandId])
  assert.equal(breakpointDismissalFocusTarget(root), root.getElementById(learnerBrandId))
  moveFocusAfterBreakpointDismissal(root)
  assert.deepEqual(root.focused, [learnerBrandId])
})

test('breakpoint dismissal without focus targets does nothing', () => {
  const root = fakeFocusRoot([])
  assert.equal(breakpointDismissalFocusTarget(root), null)
  moveFocusAfterBreakpointDismissal(root)
  assert.deepEqual(root.focused, [])
})
