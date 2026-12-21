import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import * as seo from '../site/seo.ts'
import { accountCopy, accountNavLabel, accountPageHref } from '../app/(learner)/_components/account-copy.ts'
import { isCurrentAccount } from '../app/(learner)/_components/learner-nav-identity.ts'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('the /account page renders the learner account from the shared loaders', () => {
  const page = source('app/(learner)/account/page.tsx')
  // Route and metadata
  assert.match(page, /export const dynamic = 'force-dynamic'/)
  assert.match(page, /export const metadata: Metadata = metadataForContent\(/)
  assert.match(page, /import \{metadataForContent\} from '\.\.\/\.\.\/\.\.\/site\/seo'/)
  const output = ts.transpileModule(page, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX}}).outputText
  const mod = {exports: {}}
  new Function('require', 'module', 'exports', output)(name => name === '../../../site/seo' ? seo : name === '../_components/account-copy' ? {accountCopy} : {}, mod, mod.exports)
  assert.deepEqual(mod.exports.metadata.title, {absolute: accountCopy.pageTitle})
  assert.deepEqual(mod.exports.metadata.robots, {index: false, follow: false})
  assert.equal(mod.exports.metadata.openGraph.title, accountCopy.pageTitle)
  assert.equal(mod.exports.metadata.twitter.title, accountCopy.pageTitle)
  assert.match(page, /const \{ session, docs \} = await loadEnrolledCourses\(\)/)
  assert.match(page, /const \{ payload, user \} = session/)
  assert.doesNotMatch(page, /redirect\(/, 'the page must reuse the learnerSession redirect behaviour instead of inventing a path')
  // Progress is reused from the shared helpers, never reimplemented
  assert.match(page, /learnerCourseProgress\(payload\.db\.pool, user\.id, docs\.map\(course => course\.id\)\)/)
  assert.match(page, /readCourseProgress\(progress, course\.id\)/)
  assert.match(page, /<ProgressMeter summary=\{summary\} \/>/)
  // Shell
  assert.match(page, /<PortalFrame signedIn>/)
  assert.match(page, /<PageHeading title=\{accountCopy\.pageTitle\} \/>/)
  // Help and sign-out reuse the shared controls
  assert.match(page, /<AuthHelpLine \/>/)
  assert.doesNotMatch(page, /the\.digital\.reality\.space@gmail\.com/)
  assert.match(page, /<LogoutButton \/>/)
  assert.doesNotMatch(page, /<LogoutButton iconOnly/)
})

test('the /account help line sits on a night surface card so its muted text keeps contrast', () => {
  const page = source('app/(learner)/account/page.tsx')
  const helpIndex = page.indexOf('<AuthHelpLine />')
  assert.ok(helpIndex >= 0, 'the page renders the shared help line')
  const cardIndex = page.lastIndexOf('<Card ', helpIndex)
  assert.ok(cardIndex >= 0, 'the help line is wrapped in a card')
  const cardTag = page.slice(cardIndex, helpIndex)
  assert.match(cardTag, /nightSurface/, 'the wrapping card uses the night surface')
  assert.match(page, /import \{ AuthHelpLine, nightSurface \} from '\.\.\/_components\/auth-card'/)
  // The sign-out button shares the same night surface card.
  const logoutIndex = page.indexOf('<LogoutButton />')
  assert.ok(logoutIndex > helpIndex, 'the logout button follows the help line')
  const logoutCardIndex = page.lastIndexOf('<Card ', logoutIndex)
  assert.equal(logoutCardIndex, cardIndex, 'both controls live on the same night surface card')
})

test('the /account page passes the stored name to the client editor and keeps email read-only', () => {
  const page = source('app/(learner)/account/page.tsx')
  assert.match(page, /const storedName = \(user\.name \?\? ''\)\.trim\(\)/)
  assert.match(page, /const email = user\.email/)
  // The page is still a server component: the input/form lives in the client island.
  assert.match(page, /import \{ AccountNameEditor \} from '\.\.\/_components\/account-name-editor'/)
  assert.match(page, /<AccountNameEditor initialName=\{storedName\} \/>/)
  assert.match(page, /data-testid="account-name-card"/)
  assert.doesNotMatch(page, /<input/)
  assert.doesNotMatch(page, /<form/)
  assert.doesNotMatch(page, /PATCH/)
  assert.doesNotMatch(page, /users\.update/)
  assert.doesNotMatch(page, /update\(/)
  // Email is displayed, never editable; no name fallback to the email.
  assert.match(page, /data-testid="account-email-value"/)
  assert.match(page, /dir="ltr"/)
  assert.doesNotMatch(page, /<CourseAction/)
})

test('regression: the name card exposes an edit control that opens a prefilled accessible input', () => {
  const editor = source('app/(learner)/_components/account-name-editor.tsx')
  assert.match(editor, /'use client'/)
  assert.match(editor, /data-testid="account-name-edit"/)
  // The input's test id is installed at runtime on the MUI input slot; the
  // stable id is present in JSX. Both selectors are needed by the E2E module.
  assert.match(editor, /id="account-name-input"/)
  assert.match(editor, /setAttribute\('data-testid', 'account-name-input'\)/)
  assert.match(editor, /data-testid="account-name-save"/)
  assert.match(editor, /data-testid="account-name-cancel"/)
  assert.match(editor, /data-testid="account-name-feedback"/)
  assert.match(editor, /role="alert" aria-live="assertive"/)
  assert.match(editor, /'aria-describedby': 'account-name-help account-name-feedback'/)
  assert.match(editor, /inputRef\.current\?\.focus\(\)/)
  assert.match(editor, /editRef\.current\?\.focus\(\)/)
  assert.match(editor, /router\.refresh\(\)/)
  assert.match(editor, /method: 'POST'/)
  assert.match(editor, /body: JSON\.stringify\(\{ name: checked\.value \}\)/)
  assert.doesNotMatch(editor, /email/i)
})

test('the /account page links each enrolled course to the learner course page without a resume CTA', () => {
  const page = source('app/(learner)/account/page.tsx')
  assert.match(page, /import \{ LearnerButton, LearnerLink \} from '\.\.\/_components\/learner-link'/)
  assert.match(page, /href=\{`\/learn\/\$\{course\.id\}\`\}>/)
  assert.match(page, /<LearnerButton href="\/learn"[\s\S]*?>\{accountCopy\.backToCourses\}<\/LearnerButton>/)
})

test('the /account page is a server component that does not pass NextLink down', () => {
  const page = source('app/(learner)/account/page.tsx')
  assert.doesNotMatch(page, /import NextLink from 'next\/link'/)
  assert.doesNotMatch(page, /component=\{NextLink\}/)
})

test('the /account copy module owns the minimal Hebrew editor strings and the unchanged access scope', () => {
  assert.equal(accountCopy.pageTitle, 'החשבון שלי')
  assert.equal(accountCopy.nameLabel, 'שם')
  assert.equal(accountCopy.emptyName, 'לא צוין שם')
  assert.equal(accountCopy.emailLabel, 'אימייל Google')
  assert.equal(accountCopy.coursesHeading, 'הקורסים שלי')
  assert.equal(accountCopy.noCoursesTitle, 'עדיין אין לך קורסים פתוחים')
  assert.equal(accountCopy.noCoursesBody, 'אם נרשמת עם חשבון אחר, אפשר לצאת ולהתחבר אליו.')
  assert.equal(accountCopy.backToCourses, 'חזרה לקורסים שלי')
  assert.equal(accountNavLabel, 'החשבון שלי')
  assert.equal(accountPageHref, '/account')
  assert.equal(accountCopy.nameEdit.editLabel, 'עריכת שם')
  assert.equal(accountCopy.nameEdit.save, 'שמירה')
  assert.equal(accountCopy.nameEdit.cancel, 'ביטול')
  assert.equal(accountCopy.nameEdit.errors.empty, 'נא להזין שם.')
  assert.equal(accountCopy.nameEdit.errors['too-long'], 'השם ארוך מדי. עד 60 תווים.')
  const copySource = source('app/(learner)/_components/account-copy.ts')
  // Email is still read-only; users collection update access is still admin-only.
  assert.match(copySource, /read-only/)
  assert.match(copySource, /admin-only/)
  assert.match(copySource, /POST \/account\/name/)
  assert.doesNotMatch(copySource, /name is deliberately read-only/)
})

test('the /account route marks itself dynamic and the current-page helper matches the new route', () => {
  assert.equal(isCurrentAccount('/account'), true)
  assert.equal(isCurrentAccount('/learn'), false)
  assert.equal(isCurrentAccount('/account/1'), false)
})

test('the users collection keeps update access admin-only', () => {
  const collections = source('collections/index.ts')
  const usersStart = collections.indexOf("slug: 'users'")
  const usersEnd = collections.indexOf("slug: 'courses'", usersStart)
  assert.ok(usersStart >= 0, 'the users collection is declared')
  assert.ok(usersEnd > usersStart, 'the users collection block ends before the next collection')
  const usersBlock = collections.slice(usersStart, usersEnd)
  assert.match(usersBlock, /update:\s*admin/, 'the users collection update access stays admin-only')
  assert.doesNotMatch(usersBlock, /update: \(req\)/, 'the users collection must not gain a learner-writable update rule')
})
