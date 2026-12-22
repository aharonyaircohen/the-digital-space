import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const boundary = 'app/(learner)/not-found.tsx'

test('a guest miss on the catch-all route is delegated to the learner 404 boundary', () => {
  const page = source('app/(learner)/[...sitePath]/page.tsx')
  assert.match(page, /import \{notFound\} from 'next\/navigation'/)
  assert.match(page, /if \(validPagePath\(path\) !== true\) notFound\(\)/)
})

test('the learner 404 boundary renders the branded content with its own wording and gold home CTA', () => {
  const page = source(boundary)
  assert.match(page, /export default function NotFound\(\)/)
  assert.match(page, /import \{NotFoundContent\} from '\.\/_components\/not-found-content'/)
  assert.match(page, /<PortalFrame centered wide>/)
  const props = page.match(/<NotFoundContent([\s\S]*?)\/>/)
  assert.ok(props, 'NotFoundContent receives explicit props')
  assert.match(props[1], /title="העמוד אינו זמין"/, 'learner title is preserved')
  assert.match(props[1], /subtitle="ייתכן שהקישור השתנה או שאין לך גישה לתוכן\."/, 'learner access wording is preserved')
  assert.match(props[1], /href="\/"/, 'primary action points home')
  assert.match(props[1], /label="לעמוד הבית"/, 'primary action keeps the approved home label')
  assert.equal([...page.matchAll(/<NotFoundContent\b/g)].length, 1, 'one branded content block')
  assert.doesNotMatch(page, /LearnerButton|PageHeading|variant="outlined"/, 'no sparse outlined CTA')
  assert.doesNotMatch(page, /hasSessionCredentials|readLearnerAuth|optionalLearnerUser|signedIn=/, 'no duplicated auth logic')
})

test('the branded content supplies the gold primary button and shared wayfinding', () => {
  const content = source('app/(learner)/_components/not-found-content.tsx')
  assert.match(content, /<Link className="site-button" href=\{href\} \{\.\.\.publicLinkProps\(href\)\}>\{label\}/)
  assert.match(source('site/site.css'), /\.site-button\{[^}]*background-color:var\(--gold\);background-image:var\(--cta-gradient\)/)
  assert.match(content, /<nav className="site-not-found-links" aria-label="ניווט ראשי">/)
  assert.match(content, /primaryMenuLinks\.map/)
})
