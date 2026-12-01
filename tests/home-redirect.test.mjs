import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('home page redirects guests to landing page and signed-in users to /learn', () => {
  const page = source('app/(learner)/page.tsx')
  // Guest (no user) goes to landing page unless local preview is enabled
  assert.match(page, /const \{ user \} = await readLearnerAuth\(\)/)
  assert.match(page, /if \(!user\) \{/)
  assert.match(page, /redirect\(coursePageHref\)/)
  // Signed-in user goes to /learn
  assert.match(page, /redirect\('\/learn'\)/)
  // Local preview exception preserved
  assert.match(page, /localPreviewEnabled\(\)/)
  assert.match(page, /learnerPublicPreviewEnabled/)
  assert.match(page, /<PublicHome course=\{previewCourse\} \/>/)
})

test('home page imports required helpers', () => {
  const page = source('app/(learner)/page.tsx')
  assert.match(page, /import \{ readLearnerAuth \} from '\.\/_components\/learner-data'/)
  assert.match(page, /import \{ coursePageHref \} from '\.\/_components\/auth-notices'/)
  assert.match(page, /import \{ localPreviewEnabled \} from '\.\.\/\.\.\/staging\/environment'/)
  assert.match(page, /import \{ learnerPublicPreviewEnabled, previewCourse \} from '\.\/_components\/preview-config'/)
})