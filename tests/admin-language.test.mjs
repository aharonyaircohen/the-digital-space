import {createRequire} from 'node:module'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync, readdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import ts from 'typescript'
import {getRequestLanguage} from '../node_modules/payload/dist/utilities/getRequestLanguage.js'
import {renderEmail, sampleVars, contentProblems} from '../emails/render.ts'
import {emailsAdminMessage} from '../emails/admin-copy.ts'
import {studentsAdminMessage} from '../students/admin-copy.ts'
import {parseConsent, studentCsvRows} from '../students/csv.ts'
import {adminConsentLabel, adminConsentWarning} from '../landing/admin-consent.ts'
import {CONSENT_MISSING, CONSENT_UNEVALUATED, formatConsentLabel} from '../landing/payment-consent.ts'
import {loadCourseOverview, overviewScenarios} from './helpers/course-overview-render.mjs'
import {mountCourseEmailPreview, previewResponse} from './helpers/course-email-preview-render.mjs'
import {Window} from 'happy-dom'

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const fixture = file => JSON.parse(read('tests/fixtures/admin-language/' + file))
const hebrew = /[\u0590-\u05ff]/u
const hash = source => createHash('sha256').update(source).digest('hex')
const metadataFiles = ['collections/index.ts','surveys/collection.ts','surveys/model.ts','waitlist/model.ts','offering/policies.ts','offering/model.ts','site/articles.ts','site/collections.ts','progress/collections.ts','integrations/collections.ts','grow/collection.ts','landing/collection.ts','landing/screening-collection.ts','landing/interest-collection.ts','landing/coupons.ts','emails/collections.ts','emails/suppression-collection.ts','cms/lifecycle.ts']
const adminRoot = 'app/(payload)/admin/'

function ast(file) {return ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true)}
function walk(node, visit) {visit(node); ts.forEachChild(node, child => walk(child, visit))}

// Exact literal exceptions, reviewed as content/parser contracts; no file-wide exemptions.
const contentLiterals = new Map([
  ['course-survey.tsx:בחירה', 'Surveys: learner-facing authored choice initializer'],
  ...['שם','אימייל','טלפון','הסכמה לדיוור','קורסים','מזהה Smoove'].map(value => ['student-import.tsx:' + value, 'Learner import: backwards-compatible source header recognition']),
])

test('all collection and imported lifecycle metadata is English, including options and nested fields', () => {
  for (const file of metadataFiles) walk(ast(file), node => {
    if (!ts.isPropertyAssignment(node)) return
    const key = node.name.getText().replaceAll(/["']/g, '')
    if (!['label','description','singular','plural','group'].includes(key)) return
    // Field builders may refer to a feature-owned function; inspect every literal in the expression.
    walk(node.initializer, child => {
      if (ts.isStringLiteral(child) || ts.isNoSubstitutionTemplateLiteral(child)) assert.equal(hebrew.test(child.text), false, `${file}: ${key}: ${child.text}`)
    })
  })
  assert.match(read('site/articles.ts'), /\['Water', 'Consciousness', 'Nutrition', 'Health'\]/)
})

test('custom Admin JSX, hidden labels, confirmations and errors have no Hebrew outside exact content exceptions', () => {
  const components = readdirSync(new URL('../' + adminRoot + '_components/', import.meta.url)).filter(file => /\.tsx?$/.test(file))
  for (const name of components) {
    const file = adminRoot + '_components/' + name
    walk(ast(file), node => {
      const literal = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node)
      if (literal && hebrew.test(node.text)) assert.ok(contentLiterals.has(name + ':' + node.text), `${file}: unreviewed Hebrew: ${node.text}`)
    })
    assert.doesNotMatch(read(file), /dir="rtl"|['"]he-IL['"]|textAlign: ['"]right['"]/)
  }
  assert.match(read(adminRoot + '[[...segments]]/page.tsx'), /lang="en" dir="ltr"/)
  assert.doesNotMatch(read(adminRoot + '[[...segments]]/page.tsx'), /\(learner\).*session-actions/)
})

test('installed Payload resolves fresh and persisted Hebrew preferences to English', () => {
  assert.match(read('payload.config.ts'), /fallbackLanguage: 'en', supportedLanguages: \{en\}/)
  const config = {i18n: {fallbackLanguage: 'en', supportedLanguages: {en: {}}}}
  for (const cookie of [undefined, 'he', {value: 'he'}, 'en']) {
    assert.equal(getRequestLanguage({config, cookies: new Map(cookie ? [['payload-lng', cookie]] : []), headers: new Headers({'Accept-Language': 'he-IL,he;q=0.9'})}), 'en')
  }
})

test('public and learner sources and authored defaults match the preimplementation byte hashes', () => {
  for (const [file, expected] of Object.entries(fixture('public-sha256.json'))) assert.equal(hash(readFileSync(new URL('../' + file, import.meta.url))), expected, file)
})

test('email HTML, text, sample names and RTL document stay byte-identical while Admin diagnostics are English', () => {
  const {fixtures, hashes} = fixture('email-output.json')
  fixtures.forEach((content, index) => {
    const rendered = renderEmail(content, sampleVars())
    assert.equal(hash(JSON.stringify(rendered)), hashes[index])
    assert.match(rendered.html, /lang="he" dir="rtl"/)
  })
  const problems = contentProblems({subject: '', body: '[[לבדוק]] {{unknown}}', ctaLabel: 'כפתור'})
  assert.ok(problems.some(problem => hebrew.test(problem)), 'shared Hebrew formatter is preserved')
  for (const problem of problems) assert.equal(hebrew.test(emailsAdminMessage(problem)), false)
})

test('Hebrew import aliases, boolean parsing and authored learner values survive presentation changes', () => {
  assert.equal(parseConsent('כן'), true)
  assert.equal(parseConsent('לא'), false)
  const rows = studentCsvRows('שם,אימייל,הסכמה לדיוור\nנועה,learner@example.invalid,כן', {name: 0, email: 1, marketingConsent: 2}, new Map())
  assert.equal(rows[0].input.name, 'נועה')
  assert.equal(rows[0].input.marketingConsent, true)
  const before = JSON.stringify(rows[0].input)
  studentsAdminMessage('האימייל ומזהה Smoove משויכים לרשומות שונות.')
  assert.equal(JSON.stringify(rows[0].input), before)
  assert.equal(studentsAdminMessage('קורס לא מוכר: missing'), 'Unknown course: missing')
  assert.equal(studentsAdminMessage('יש להזין שם באורך 1–120 תווים.'), 'Enter a name of 1–120 characters.')
})

test('Admin consent mapping retains Missing and Unable to check warnings and shared Hebrew output', () => {
  assert.equal(formatConsentLabel({status: 'missing'}), CONSENT_MISSING)
  assert.equal(adminConsentLabel(CONSENT_MISSING), 'Missing')
  assert.equal(adminConsentLabel(CONSENT_UNEVALUATED), 'Unable to check')
  for (const value of [CONSENT_MISSING, CONSENT_UNEVALUATED]) assert.equal(adminConsentWarning(value), true)
  assert.equal(adminConsentWarning('כן'), false)
  assert.equal(adminConsentLabel('כן, 2026-12-01T10:00:00.000Z, v1'), 'Yes, 2026-12-01T10:00:00.000Z, v1')
})

function chromeText(document) {
  const clone = document.body.cloneNode(true)
  clone.querySelectorAll('[data-admin-content], iframe').forEach(node => node.remove())
  assert.equal(hebrew.test(clone.textContent), false, clone.textContent)
  for (const node of clone.querySelectorAll('*')) for (const attr of ['aria-label','title','placeholder','data-label']) assert.equal(hebrew.test(node.getAttribute(attr) || ''), false, attr)
}

test('real overview loading, empty, errors, permission branches and warnings render English LTR', () => {
  const component = loadCourseOverview(), window = new Window()
  try {for (const scenario of overviewScenarios()) {
    window.document.body.innerHTML = component.render(scenario.component, scenario.props)
    chromeText(window.document)
    assert.equal(window.document.querySelector('fieldset').dir, 'ltr')
  }} finally {window.happyDOM.abort()}
})

test('real preview preserves Hebrew authored content in narrow isolated regions and RTL iframe', async () => {
  const response = previewResponse({title: 'כותרת מקורית', subject: 'נושא מקורי', text: 'תוכן מקורי', html: '<html lang="he" dir="rtl"><body>תוכן מקורי</body></html>', heldReason: 'The closing survey is disabled; the email is held until it is enabled.'})
  const view = await mountCourseEmailPreview({response})
  try {
    await view.submit()
    chromeText(view.document)
    assert.match(view.document.querySelector('iframe').srcdoc, /dir="rtl"/)
    assert.equal(view.document.querySelector('pre').textContent, 'תוכן מקורי')
    assert.equal(view.document.querySelector('pre').dir, 'auto')
  } finally {await view.close()}
})


test('collection slugs, field names, types, defaults, relations and persisted option values match the pinned schema', () => {
  const keys = new Set(['name','type','slug','collection','relationTo','on','defaultValue'])
  for (const [file, expected] of Object.entries(fixture('identifiers.json'))) {
    const source = ast(file), actual = []
    walk(source, node => {
      if (!ts.isPropertyAssignment(node)) return
      const key = node.name.getText(source).replaceAll(/["']/g, '')
      if (keys.has(key)) actual.push([key, ts.isStringLiteral(node.initializer) ? node.initializer.text : node.initializer.getText(source).replace(/\s+/g, ' ')])
      if (key === 'options' && ts.isArrayLiteralExpression(node.initializer)) actual.push(['options', node.initializer.elements.flatMap(option => {
        if (ts.isStringLiteral(option)) return [option.text]
        if (ts.isObjectLiteralExpression(option)) {
          const value = option.properties.find(prop => ts.isPropertyAssignment(prop) && prop.name.getText(source) === 'value')
          if (value && ts.isStringLiteral(value.initializer)) return [value.initializer.text]
        }
        return []
      })])
    })
    assert.deepEqual(actual.filter(([key, value]) => key !== 'options' || value.length), expected.filter(([key, value]) => key !== 'options' || value.length), file)
  }
})

test('shared diagnostic producers are covered at their feature-owned Admin boundary', () => {
  const studentFiles = ['students/csv.ts','students/csv-encoding.ts','students/enroll.ts','students/postgres.ts','students/smoove.ts']
  for (const file of studentFiles) walk(ast(file), node => {
    if (!ts.isStringLiteral(node) || !hebrew.test(node.text)) return
    let parent = node.parent, diagnostic = false
    while (parent && !ts.isSourceFile(parent)) {
      if (ts.isNewExpression(parent) && parent.expression.getText() === 'StudentInputError') diagnostic = true
      if (ts.isVariableDeclaration(parent) && parent.name.getText() === 'warning') diagnostic = true
      parent = parent.parent
    }
    if (diagnostic) assert.equal(hebrew.test(studentsAdminMessage(node.text)), false, file + ': uncovered diagnostic: ' + node.text)
  })
  for (const file of ['admin/course-overview-endpoints.ts','admin/email-job-heartbeat-endpoints.ts','admin/email-job-heartbeat.ts','emails/endpoints.ts','emails/suppression-endpoints.ts','students/endpoints.ts','grow/endpoints.ts','integrations/endpoints.ts','landing/export.ts','landing/interest-endpoints.ts','landing/unpaid-consents-endpoints.ts','landing/unpaid-consents.ts']) {
    walk(ast(file), node => {
      if (ts.isStringLiteral(node) || ts.isJsxText(node)) assert.equal(hebrew.test(node.text), false, `${file}: Admin-only producer has Hebrew chrome`)
    })
  }
})

test('Admin auth response translates only known errors and preserves status, headers and authored data', async () => {
  const {adminAuthResponse} = await import('../admin/auth-response.ts')
  const body = {errors: [{message: 'האימייל או הסיסמה שגויים.'}], data: {name: 'שם מקורי'}}
  const response = await adminAuthResponse(async () => Response.json(body, {status: 401, headers: {'cache-control': 'no-store', 'x-fixture': 'yes'}}))(new Request('http://127.0.0.1/admin/api/users/login'), {})
  assert.equal(response.status, 401)
  assert.equal(response.headers.get('x-fixture'), 'yes')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const result = await response.json()
  assert.equal(result.errors[0].message, 'The email or password is incorrect.')
  assert.equal(result.data.name, 'שם מקורי')
  assert.equal(body.errors[0].message, 'האימייל או הסיסמה שגויים.')
  const successful = Response.json({name: 'שם מקורי'})
  assert.equal(await adminAuthResponse(async () => successful)(new Request('http://127.0.0.1/admin/api/users'), {}), successful)
})

test('email metadata validation preserves loaded and saved authored Hebrew bytes', async () => {
  const {CourseEmails} = await import('../emails/collections.ts')
  const authored = {subject: 'שלום {{firstName}}', body: 'תוכן מקורי\n\nפסקה שנייה', ctaLabel: 'כניסה', ctaUrl: '{{courseUrl}}', trigger: 'enrollment', status: 'draft'}
  const saved = CourseEmails.hooks.beforeValidate[0]({data: structuredClone(authored), originalDoc: {}})
  for (const field of ['subject','body','ctaLabel','ctaUrl']) assert.equal(Buffer.compare(Buffer.from(saved[field]), Buffer.from(authored[field])), 0, field)
})


test('shared survey and progress learner handlers are byte-identical to the pinned baseline', () => {
  for (const [file, expected] of Object.entries(fixture('learner-handlers.json'))) assert.equal(hash(read(file).split("const report: Endpoint['handler']", 1)[0]), expected, file)
})

test('Hebrew CMS data stays available in editable native fields and isolated custom displays', () => {
  const expected = new Map([
    ['collections/index.ts', ['title', 'description', 'body']],
    ['offering/model.ts', ['heroTitle', 'lead', 'sections', 'faqs']],
    ['surveys/collection.ts', ['surveyBeforeTitle', 'surveyBeforeIntro', 'surveyQuestions', 'surveyAfterTitle', 'surveyQuestionsAfter']],
  ])
  for (const [file, names] of expected) {
    const found = new Set()
    walk(ast(file), node => {
      if (!ts.isObjectLiteralExpression(node)) return
      const name = node.properties.find(prop => ts.isPropertyAssignment(prop) && prop.name.getText() === 'name')
      if (!name || !ts.isStringLiteral(name.initializer) || !names.includes(name.initializer.text)) return
      found.add(name.initializer.text)
      const admin = node.properties.find(prop => ts.isPropertyAssignment(prop) && prop.name.getText() === 'admin')
      if (admin) assert.doesNotMatch(admin.getText(), /hidden:\s*true|readOnly:\s*true|condition\s*:/, file + ':' + name.initializer.text)
    })
    assert.deepEqual([...found].sort(), [...names].sort(), file)
  }
  for (const [file, expression] of [
    ['students.tsx', '{student.name}'], ['student-enrollments.tsx', '{row.label}'],
    ['copy-email-set.tsx', '{row.title}'], ['email-preview.tsx', "{rendered.subject || '—'}"],
  ]) assert.ok(read(adminRoot + '_components/' + file).includes('<bdi data-admin-content="authored">' + expression + '</bdi>'), file)
  assert.doesNotMatch(read(adminRoot + '_components/course-waitlist.tsx'), /<option[^>]*><bdi/)
})

test('suppression duplicate and stale-clear errors are English only at the Admin boundary', async () => {
  const {suppressionAdminOperation} = await import('../emails/suppression-admin.ts')
  const {addSuppression, clearSuppression} = await import('../emails/suppression.ts')
  const duplicate = {connect: async () => ({query: async sql => {
    if (sql.includes('INSERT INTO')) throw Object.assign(new Error('duplicate fixture'), {code: '23505'})
    return {rows: []}
  }, release() {}})}
  const add = () => addSuppression(duplicate, {email: 'qa@example.invalid', reason: 'manual'})
  await assert.rejects(add, error => error.status === 409 && hebrew.test(error.message))
  await assert.rejects(() => suppressionAdminOperation(add), error => error.status === 409 && error.message === 'This address is already suppressed.')
  const clear = () => clearSuppression({query: async () => ({rows: []})}, {id: 42})
  await assert.rejects(() => suppressionAdminOperation(clear), error => error.status === 404 && error.message === 'No active suppression was found for this address.')
  const unexpected = new Error('fixture internal failure')
  await assert.rejects(() => suppressionAdminOperation(async () => {throw unexpected}), error => error === unexpected)
  assert.match(read('emails/suppression-endpoints.ts'), /suppressionAdminOperation\(\(\) => addSuppression/)
  assert.match(read('emails/suppression-endpoints.ts'), /suppressionAdminOperation\(\(\) => clearSuppression/)
})

test('survey toggle and envelope edit locks keep their semantics with English Admin errors', async () => {
  const source = read('surveys/postgres.ts').split('const lockedFields = ')[1].split('export async function readSurveyReport')[0]
  const js = ts.transpileModule('const lockedFields = ' + source.replace('export async function', 'async function'), {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText
  const {APIError} = await import('payload')
  const {isDeepStrictEqual} = await import('node:util')
  const lockSurveyEdits = new Function('APIError', 'isDeepStrictEqual', 'configuration', js + ';return lockSurveyEdits')(APIError, isDeepStrictEqual, 'fixture query')
  const row = {locked: true, survey_enabled: true, survey_before_title: 'מקורי'}
  const req = {user: {role: 'admin'}, payload: {db: {pool: {query: async () => ({rows: [row]})}}}}
  for (const data of [{surveyEnabled: false}, {surveyBeforeTitle: 'שונה'}]) {
    await assert.rejects(() => lockSurveyEdits(req, {id: 42}, data), error => error.status === 400 && error.message === 'Surveys cannot be disabled or edited after responses have been received.')
    await assert.rejects(() => lockSurveyEdits({...req, user: undefined}, {id: 42}, data), error => error.status === 400 && hebrew.test(error.message))
  }
  await lockSurveyEdits(req, {id: 42}, {surveyBeforeTitle: 'מקורי'})
})

test('payment detail field and list cell share English consent rendering without altering evidence', () => {
  const source = read(adminRoot + '_components/grow-admin.tsx')
  assert.match(read('grow/collection.ts'), /Field:'\.\/app\/\(payload\)\/admin\/_components\/grow-admin#ConsentField'/)
  assert.match(source, /function ConsentField[\s\S]*<ConsentCell cellData=\{value\}/)
  const compiled = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX}}).outputText
  const require = createRequire(import.meta.url), compiledModule = {exports: {}}
  let value
  new Function('require','module','exports',compiled)(id => {
    if (id === '@payloadcms/ui') return {useField: () => ({value})}
    if (id.includes('landing/admin-consent')) return {adminConsentLabel, adminConsentWarning}
    if (id === 'next/link') return {default: 'a'}
    return require(id)
  },compiledModule,compiledModule.exports)
  for (value of ['חסרה', 'לא ניתן לבדוק', 'כן, 2026-12-01T10:00:00.000Z, v1']) {
    const html = renderToStaticMarkup(createElement(compiledModule.exports.ConsentField, {path: 'consentStatus'}))
    assert.equal(hebrew.test(html), false)
    assert.ok(html.includes(adminConsentLabel(value)))
  }
})
