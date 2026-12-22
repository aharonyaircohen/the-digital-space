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
const module = {exports: {}}
new Function('require', 'module', 'exports', compiled)(specifier => {
  if (specifier === '../integrations/collections') return {integrationAccess: {}}
  if (specifier === '../landing/payment-consent') return {}
  throw Error('Unexpected metadata dependency: ' + specifier)
}, module, module.exports)
const {growCourseFields} = module.exports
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

test('survey Admin stays byte-identical until the live staging PR #341 parity gate', () => {
  assert.equal(createHash('sha256').update(read('surveys/collection.ts')).digest('hex'), '9d214995358af2693aa080675c10aa5f653847e9773419d6ea3230939ef2107d')
  assert.match(read('collections/index.ts'), /\.\.\.surveyCourseFields,/)
  const adr = read('docs/adr/courses-domain-split.md')
  assert.match(adr, /live staging PR #341 parity check/)
  assert.match(adr, /zero DB column\/table deletion/)
})

test('only the unused registration helper is retired; active lifecycle exports remain', () => {
  const source = read('landing/lifecycle.ts')
  assert.doesNotMatch(source, /legacyRegistrationOpen|isRegistrationOpen/)
  assert.match(source, /export async function legacyOffering\(/)
  assert.match(source, /export async function legacyCheckoutIsActive\(/)
})
