import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import ts from 'typescript'
import {mountConversion, workspace} from './helpers/waitlist-conversion-render.mjs'

const source = readFileSync(new URL('../app/(payload)/admin/_components/waitlist-conversion.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('../app/(payload)/admin/_components/waitlist-conversion.css', import.meta.url), 'utf8')

test('workspace imports isolated native Payload styling, including responsive cards and danger actions', () => {
 assert.match(source, /import ['"]\.\/waitlist-conversion\.css['"]/)
 // Strip comments and media wrappers, then inspect every selector rather than only the root rule.
 const selectors = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media[^{}]+\{/g, '').matchAll(/([^{}]+)\{/g)
 for (const [, group] of selectors) for (const selector of group.split(/,(?![^()]*\))/)) {
  assert.match(selector.trim(), /^(?:\[data-conversion-workspace\]|main:has\(> \[data-conversion-workspace\]\))/)
 }
 for (const [, token] of css.matchAll(/var\((--[^),]+)/g)) assert.match(token, /^--(?:theme-(?:bg|text|border-color|input-bg|(?:elevation|success|error)-[a-zA-Z0-9-]+)|style-radius-[a-zA-Z0-9-]+)$/)
 assert.doesNotMatch(css, /#[\da-f]{3,8}\b|\brgba?\(|\bhsla?\(/i)
 assert.match(css, /min-block-size: 44px/)
 assert.match(css, /@media \(max-width: 700px\)/)
 assert.match(css, /button\.conversion-danger/)
})

test('disabled environment has a friendly alert with the raw code in secondary details', async () => {
 const view = await mountConversion({error: 'conversion_disabled'})
 try {
  const alert = view.document.querySelector('[role=alert]')
  assert.equal(alert.querySelector('strong').textContent, 'Waitlist conversion is currently disabled on this environment.')
  assert.equal(alert.querySelector('details code').textContent, 'conversion_disabled')
  assert.equal(alert.querySelector('details').open, false)
  assert.equal(view.document.querySelector('[data-conversion-workspace]').dir, 'ltr')
 } finally {await view.close()}
})

test('other errors keep their exact message and refresh guidance', async () => {
 const view = await mountConversion({error: 'readiness_required'})
 try {
  assert.match(view.document.querySelector('[role=alert]').textContent, /readiness_required.*Refresh to review current state\./)
  assert.equal(view.document.querySelector('[role=alert] details'), null)
 } finally {await view.close()}
})

test('progress and metrics follow the existing step transitions and retain labels', async () => {
 const view = await mountConversion()
 try {
  assert.equal(view.document.querySelectorAll('.conversion-steps li').length, 4)
  assert.equal(view.document.querySelector('[aria-current=step]').textContent.includes('Delivery and readiness'), true)
  assert.equal(view.document.querySelectorAll('[data-step-state=upcoming]').length, 3)
  assert.equal(view.document.querySelector('.conversion-metrics dd').textContent, '15')
  assert.equal(view.document.querySelector('label select').parentElement.textContent.startsWith('Existing delivery'), true)
  await view.click('Next')
  assert.equal(view.document.querySelector('[aria-current=step]').textContent.includes('Registration plan'), true)
  assert.equal(view.document.querySelectorAll('[data-step-state=completed]').length, 1)
  assert.equal(view.document.querySelector('h2#conversion-step-2').textContent, '2. Registration plan')
  await view.click('Back')
  assert.ok(view.document.querySelector('#conversion-step-1'))
 } finally {await view.close()}
})

test('saving keeps the command, CSRF, revision and disabled busy contract', async () => {
 let finish
 let offering = null
 const view = await mountConversion({request: async (url, options) => {
  if (options?.method === 'POST') {
   await new Promise(resolve => {finish = resolve})
   offering = {id: 1, state: 'draft', revision: 1, priority: true}
  }
  return {ok: true, json: async () => ({...workspace, offering})}
 }})
 try {
  await view.click('Next')
  await view.click('Save draft')
  assert.equal(view.document.querySelector('[data-conversion-workspace]').getAttribute('aria-busy'), 'true')
  assert.match(view.document.querySelector('.conversion-busy').textContent, /Working/)
  assert.ok([...view.document.querySelectorAll('button')].find(el => el.textContent === 'Save draft').disabled)
  const call = view.calls.find(call => call.options?.method === 'POST')
  assert.equal(call.url, '/admin/api/waitlist-conversion/courses/8/command')
  assert.deepEqual({...JSON.parse(call.options.body), commandId: 'uuid'}, {
   action: 'save', commandId: 'uuid', expectedRevision: 0, cohortId: null,
   priority: true, capacity: null, recommendedMinimum: null, csrf: 'synthetic-csrf',
  })
  assert.equal(call.options.credentials, 'same-origin')
  await view.settle(async () => {finish()})
  assert.equal(view.document.querySelector('.conversion-state').textContent, 'State: draft.')
  assert.ok(view.document.querySelector('#conversion-step-4'))
  assert.match(view.document.querySelector('[role=status]').textContent, /Action recorded/)
 } finally {await view.close()}
})

test('existing offerings retain step 4 and the exact State: draft. QA hook', async () => {
 const view = await mountConversion({response: {...workspace, offering: {id: 1, state: 'draft', revision: 2}}})
 try {
  assert.equal(view.document.querySelector('.conversion-state').textContent, 'State: draft.')
  assert.ok(view.document.querySelector('#conversion-step-4'))
  assert.ok(view.document.querySelector('fieldset'))
 } finally {await view.close()}
})

test('anonymous, learner and disabled admins remain denied without API calls', async () => {
 for (const user of [null, {role: 'learner'}, {role: 'admin', disabled: true}]) {
  const view = await mountConversion({user})
  try {
   assert.equal(view.document.body.textContent, 'Admin access required.')
   assert.equal(view.calls.length, 0)
  } finally {await view.close()}
 }
})

test('authored content and all preview iframe sandboxes remain intact', () => {
 const ast = ts.createSourceFile('view.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
 let frames = 0
 function visit(node) {
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === 'iframe') {
   frames++
   const sandbox = node.attributes.properties.find(prop => prop.name?.getText(ast) === 'sandbox')
   assert.equal(sandbox?.initializer?.text, '')
  }
  ts.forEachChild(node, visit)
 }
 visit(ast)
 assert.equal(frames, 3)
 assert.match(source, /<bdi data-admin-content="authored">\{preview.sample.subject\}<\/bdi>/)
 assert.match(source, /data-admin-content="authored">\{c.label\}/)
})

// Snapshot the security-sensitive event handlers and disabled conditions from develop
// before the presentation-only change. Layout changes cannot silently weaken a gate.
test('all original event handlers and disabled conditions are unchanged', () => {
 const ast = ts.createSourceFile('view.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
 const printer = ts.createPrinter({removeComments: true})
 const attributes = []
 function visit(node) {
  if (ts.isJsxAttribute(node) && /^(onClick|onChange|disabled)$/.test(node.name.getText(ast))) {
   attributes.push(printer.printNode(ts.EmitHint.Unspecified, node, ast))
  }
  ts.forEachChild(node, visit)
 }
 visit(ast)
 assert.equal(createHash('sha256').update(JSON.stringify(attributes)).digest('hex'), '229d0618d806b4dafb6ba2a20291bfa7b75d3c66635951354cdca7a14b9e1c08')
})
