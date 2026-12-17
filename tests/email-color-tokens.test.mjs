import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { rawComponentColors } from './component-color-ratchet.mjs'
import { baseModule } from './b2-base.mjs'
import * as view from '../app/emails/unsubscribe/view.ts'
import { renderEmail } from '../emails/render.ts'

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
test('standalone and email consumers have an empty shared AST color allowance', () => {
  for (const file of ['app/emails/unsubscribe/view.ts', 'emails/render.ts'])
    assert.deepEqual(rawComponentColors(read(file)), [], file)
})

test('standalone response contracts and escaping equal base outside CSS and build identity', async () => {
  const before = await baseModule('unsubscribe-view', 'app/emails/unsubscribe/view.ts')
  for (const name of ['notFoundResponse', 'invalidResponse', 'confirmResponse', 'successResponse', 'alreadyResponse', 'errorResponse']) {
    const argument = '/emails/unsubscribe?u=synthetic&t=<>&"\''
    const old = before[name](argument), current = view[name](argument)
    assert.equal(current.status, old.status, name)
    assert.deepEqual([...current.headers], [...old.headers], name)
    const stripCSS = html => html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<meta name="build-sha" content="[^"]*">/, '')
    assert.equal(stripCSS(await current.text()), stripCSS(await old.text()), name)
  }
})

test('email HTML, text and subject exactly equal actual base across optional, URL and escaping variants', async () => {
  const before = await baseModule('email-render', 'emails/render.ts')
  const vars = {firstName: '<נועה & "\'>', courseTitle: 'קורס & <נשימה>', courseUrl: 'https://example.invalid/course?a=1&b=2', unsubscribeUrl: 'https://example.invalid/emails/unsubscribe?u=synthetic&t=a&b="<>'}
  for (const body of ['', 'שלום {{firstName}},\nשורה\n\nפסקה', 'https://example.invalid/a?b=1&c=2. וגם http://example.invalid/x!', '<script> & " \' {{courseTitle}} {{unknown}}'])
    for (const [ctaLabel, ctaUrl] of [[undefined, undefined], [null, null], ['', ''], ['  ', ' https://example.invalid '], ['כאן <&"\'>', '{{courseUrl}}'], ['שם', 'javascript:alert(1)'], ['שם', 'http://example.invalid/a?q="<&'], ['', 'https://example.invalid'], ['שם', null]]) {
      const content = {subject: ' היי {{firstName}} , {{courseTitle}}\n ', body, ctaLabel, ctaUrl}
      assert.deepEqual(renderEmail(content, vars), before.renderEmail(content, vars))
    }
})

test('standalone root and entire local cascade retain every independent base declaration', async () => {
  const { compile } = await import('stylis')
  const { embeddedEmailTokens } = await import('../scripts/embed-email-tokens.mjs')
  const before = await baseModule('unsubscribe-view', 'app/emails/unsubscribe/view.ts')
  const styles = async module => (await module.successResponse().text()).match(/<style>([\s\S]*?)<\/style>/)[1]
  const old = await styles(before), current = await styles(view)
  const root = css => Object.fromEntries(compile(css).filter(node => node.type === 'rule' && node.props.includes(':root'))
    .flatMap(node => node.children.filter(child => child.type === 'decl').map(child => [child.props, child.children])))
  const oldRoot = root(old), currentRoot = root(current)
  for (const [key, value] of Object.entries(oldRoot)) assert.equal(currentRoot[key], key === '--r-pill' ? 'var(--r-lg)' : value, key)
  assert.equal(current.slice(current.indexOf('[data-dark]'))
    .replaceAll('var(--unsubscribe-button-hover)', '#f6d09c')
    .replaceAll('var(--unsubscribe-button-outline)', '#a57c56'), old.slice(old.indexOf('[data-dark]')))
  assert.equal(read('app/email-page-tokens.generated.ts'), embeddedEmailTokens(read('app/tokens.css')))
  assert.throws(() => embeddedEmailTokens(':root{--bad:</style>}'), /Unsafe/)
  assert.doesNotMatch(read('app/emails/unsubscribe/view.ts'), /readFile|node:fs|fetch\(/)
})

test('numeric email adapter matches independent base values and shared semantic roles', async () => {
  const { emailColors } = await import('../emails/color-tokens.ts')
  const { compile } = await import('stylis')
  // Literal source paints at 8738c107, independent of both migrated owners.
  assert.deepEqual(emailColors, {link:'#5b4bb7', button:'#5b4bb7', onButton:'#ffffff', background:'#f6f4fb', surface:'#ffffff', text:'#222', divider:'#e5e1f0', muted:'#777'})
  const tokens = Object.fromEntries(compile(read('app/tokens.css')).find(node => node.type === 'rule' && node.props.includes(':root'))
    .children.filter(node => node.type === 'decl').map(node => [node.props, node.children]))
  function resolve(key, seen = new Set()) {
    assert.ok(tokens[key], key)
    assert.ok(!seen.has(key), key)
    return tokens[key].replace(/var\((--[\w-]+)\)/g, (_, role) => resolve(role, new Set([...seen, key])))
  }
  for (const [role, value] of Object.entries(emailColors))
    assert.equal(resolve('--email-' + role.replace(/[A-Z]/g, ch => '-' + ch.toLowerCase())), value, role)
  assert.equal(resolve('--unsubscribe-button-hover'), '#f6d09c')
  assert.equal(resolve('--unsubscribe-button-outline'), '#a57c56')
})
