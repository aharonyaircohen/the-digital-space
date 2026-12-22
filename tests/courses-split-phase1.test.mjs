import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import {catalogFields} from '../site/collections.ts'
import {offeringFields} from '../offering/model.ts'

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
// Import the real metadata without loading unrelated integration/DB modules.
const compiled = ts.transpileModule(read('grow/collection.ts'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
}).outputText
const loaded = {exports: {}}
new Function('require', 'module', 'exports', compiled)(specifier => {
  if (specifier === '../integrations/collections') return {integrationAccess: {}}
  if (specifier === '../landing/payment-consent') return {}
  throw Error('Unexpected metadata dependency: ' + specifier)
}, loaded, loaded.exports)
const {growCourseFields} = loaded.exports
const field = (fields, name) => {
  const result = fields.find(entry => entry.name === name)
  assert.ok(result, 'Persisted field must remain: ' + name)
  return result
}

test('Course compatibility editors are hidden while canonical editors stay usable', () => {
  const catalog = field(catalogFields, 'catalog').fields
  assert.equal(field(catalog, 'status').admin.hidden, true)
  assert.notEqual(field(catalog, 'display').admin?.hidden, true)
  const landing = field(offeringFields, 'landing').fields
  assert.equal(field(landing, 'template').admin.hidden, true)
  for (const name of ['heroTitle', 'lead', 'sections', 'faqs']) {
    assert.notEqual(field(landing, name).admin?.hidden, true)
  }
  const commerce = field(offeringFields, 'commerce').fields
  for (const name of ['priceMinor', 'growPageUrl', 'growPageId', 'registrationMode']) {
    assert.notEqual(field(commerce, name).admin?.hidden, true)
  }
  for (const name of ['growPageUrl', 'growExpectedSum', 'growPageId']) {
    assert.equal(field(growCourseFields, name).admin.hidden, true)
    assert.equal(field(growCourseFields, name).admin.readOnly, true)
  }
  assert.notEqual(field(growCourseFields, 'growConnection').admin.hidden, true)
})

test('hiding legacy Grow views retains storage, validation and access protections', () => {
  const hash = field(growCourseFields, 'growWebhookTokenHash')
  assert.equal(hash.type, 'text')
  assert.equal(hash.unique, true)
  for (const operation of ['read', 'create', 'update']) assert.equal(hash.access[operation](), false)
  const url = field(growCourseFields, 'growPageUrl')
  assert.equal(url.validate('https://pay.grow.link/existing'), true)
  assert.notEqual(url.validate('http://pay.grow.link/existing'), true)
  assert.notEqual(url.validate('https://user:password@example.invalid/existing'), true)
  for (const user of [null, {role: 'learner'}, {role: 'admin', disabled: true}]) {
    assert.ok(!url.access.read({req: {user}}))
  }
  assert.equal(url.access.read({req: {user: {role: 'admin', disabled: false}}}), true)
  for (const name of ['growPageUrl', 'growExpectedSum', 'growPageId']) {
    const legacy = field(growCourseFields, name)
    for (const operation of ['create', 'update']) assert.equal(legacy.access[operation](), false)
  }
  assert.equal(field(growCourseFields, 'growExpectedSum').min, 0)
  assert.equal(field(growCourseFields, 'growPageId').maxLength, 160)
  const template = field(field(offeringFields, 'landing').fields, 'template')
  assert.equal(template.defaultValue, 'generic')
  assert.deepEqual(template.options.map(option => option.value), ['generic', 'legacyJourney'])
})

test('legacy survey definitions and response storage remain byte-identical after the parity gate', () => {
  assert.equal(createHash('sha256').update(read('surveys/collection.ts')).digest('hex'), '9d214995358af2693aa080675c10aa5f653847e9773419d6ea3230939ef2107d')
  assert.match(read('collections/index.ts'), /\.\.\.surveyCourseFields\.map\(field => \(\{\.\.\.field, admin: \{\.\.\.field\.admin, hidden: true\}\} as Field\)\)/)
  assert.match(read('collections/index.ts'), /surveyPlacementField\('course'\)/)
  const adr = read('docs/adr/courses-domain-split.md')
  assert.match(adr, /live staging PR #341 parity check/)
  assert.match(adr, /zero DB column\/table deletion/)
  assert.match(adr, /e5f8059/)
  assert.match(adr, /3 responses, 3 evidence records, 0 changed, 0 unmatched/)
})

test('only the unused registration helper is retired; active lifecycle exports remain', () => {
  const source = read('landing/lifecycle.ts')
  assert.doesNotMatch(source, /legacyRegistrationOpen|isRegistrationOpen/)
  assert.match(source, /export async function legacyOffering\(/)
  assert.match(source, /export async function legacyCheckoutIsActive\(/)
})

// Evaluate the actual Courses inclusion expression, so tests cover the UI projection
// while the full source hash above protects defaults, validation and response storage.
test('every legacy survey editor is hidden without changing field metadata', () => {
  const compiled = ts.transpileModule(read('surveys/collection.ts'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
  }).outputText
  const loaded = {exports: {}}
  new Function('require', 'module', 'exports', compiled)(() => ({
    defaultQuestions: [{label: 'Original multilingual content'}],
    validQuestions: value => Array.isArray(value) && value.length > 0,
    validQuestionsOrEmpty: value => !value || Array.isArray(value),
  }), loaded, loaded.exports)
  const {surveyCourseFields} = loaded.exports
  const expression = read('collections/index.ts').match(/\.\.\.(surveyCourseFields\.map\([^\n]+)/)[1].replace(/,$/, '')
  const js = ts.transpileModule('const hidden = ' + expression, {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText
  const hidden = new Function('surveyCourseFields', js + ';return hidden')(surveyCourseFields)
  assert.equal(hidden.length, 15)
  for (const [index, projected] of hidden.entries()) {
    const original = surveyCourseFields[index]
    assert.equal(projected.admin.hidden, true, original.name)
    assert.deepEqual(projected, {...original, admin: {...original.admin, hidden: true}})
    assert.equal(projected.validate, original.validate)
    assert.equal(projected.defaultValue, original.defaultValue)
    assert.equal(projected.access, original.access)
  }
})
