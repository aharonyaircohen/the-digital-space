import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {Window} from 'happy-dom'
import {siteOrigin} from '../site/seo.ts'
import {unsubscribeCopy} from '../app/emails/unsubscribe/copy.ts'
import { rawComponentColors } from './component-color-ratchet.mjs'
import { baseModule } from './b2-base.mjs'
import * as view from '../app/emails/unsubscribe/view.ts'
import { renderEmail } from '../emails/render.ts'

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
test('standalone and email consumers have an empty shared AST color allowance', () => {
  for (const file of ['app/emails/unsubscribe/view.ts', 'emails/render.ts'])
    assert.deepEqual(rawComponentColors(read(file)), [], file)
})

test('standalone response contracts and escaping equal base outside CSS, build identity and approved metadata', async () => {
  const before = await baseModule('unsubscribe-view', 'app/emails/unsubscribe/view.ts')
  for (const name of ['notFoundResponse', 'invalidResponse', 'confirmResponse', 'successResponse', 'alreadyResponse', 'errorResponse']) {
    const argument = '/emails/unsubscribe?u=synthetic&t=<>&"\''
    const old = before[name](argument), current = view[name](argument)
    assert.equal(current.status, old.status, name)
    assert.deepEqual([...current.headers], [...old.headers], name)
    // Only the approved metadata additions may differ; all body/escaping contracts stay exact.
    const stripMetadata = html => html
      .replace(/<meta name="(?:description|twitter:[^"]+)" content="[^"]*">/g, '')
      .replace(/<meta property="og:[^"]+" content="[^"]*">/g, '')
      .replace(/<link rel="canonical" href="[^"]*">/g, '')
    const stripCSS = html => html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<meta name="build-sha" content="[^"]*">/, '')
    assert.equal(stripMetadata(stripCSS(await current.text())), stripCSS(await old.text()), name)
  }
})

test('every standalone HTML state has complete generic social tags without token data', async () => {
  const origin = siteOrigin()
  const canonical = origin + '/emails/unsubscribe'
  const expected = {
    description: unsubscribeCopy.confirmBody,
    'og:title': unsubscribeCopy.confirmTitle,
    'og:description': unsubscribeCopy.confirmBody,
    'og:image': origin + '/images/social/brand-default.jpg',
    'og:url': canonical,
    'og:type': 'website',
    'og:locale': 'he_IL',
    'twitter:card': 'summary_large_image',
    'twitter:title': unsubscribeCopy.confirmTitle,
    'twitter:description': unsubscribeCopy.confirmBody,
    'twitter:image': origin + '/images/social/brand-default.jpg',
  }
  for (const name of ['invalidResponse', 'confirmResponse', 'successResponse', 'alreadyResponse', 'errorResponse']) {
    const window = new Window()
    try {
      const response = view[name]('/emails/unsubscribe?u=synthetic&t=<>&"\'')
      window.document.write(await response.text())
      const {head} = window.document
      for (const [key, value] of Object.entries(expected)) {
        const attribute = key.startsWith('og:') ? 'property' : 'name'
        const tags = head.querySelectorAll(`meta[${attribute}="${key}"]`)
        assert.equal(tags.length, 1, `${name}: exactly one ${key}`)
        assert.equal(tags[0].getAttribute('content'), value, `${name}: ${key}`)
      }
      const links = head.querySelectorAll('link[rel="canonical"]')
      assert.equal(links.length, 1, name)
      assert.equal(links[0].getAttribute('href'), canonical, name)
      assert.equal(head.querySelector('meta[name="robots"]').getAttribute('content'), 'noindex')
      for (const tag of head.querySelectorAll('meta[property^="og:"], meta[name^="twitter:"], meta[name="description"], link[rel="canonical"]'))
        assert.doesNotMatch(tag.outerHTML, /synthetic|[?&](?:u|t)=|&lt;|&gt;/, name)
    } finally {window.happyDOM.abort()}
  }
})

test('email markup, text and subject equal the historical base outside approved palette values', async () => {
  const before = await baseModule('email-render', 'emails/render.ts')
  const vars = {firstName: '<נועה & "\'>', courseTitle: 'קורס & <נשימה>', courseUrl: 'https://example.invalid/course?a=1&b=2', unsubscribeUrl: 'https://example.invalid/emails/unsubscribe?u=synthetic&t=a&b="<>'}
  for (const body of ['', 'שלום {{firstName}},\nשורה\n\nפסקה', 'https://example.invalid/a?b=1&c=2. וגם http://example.invalid/x!', '<script> & " \' {{courseTitle}} {{unknown}}'])
    for (const [ctaLabel, ctaUrl] of [[undefined, undefined], [null, null], ['', ''], ['  ', ' https://example.invalid '], ['כאן <&"\'>', '{{courseUrl}}'], ['שם', 'javascript:alert(1)'], ['שם', 'http://example.invalid/a?q="<&'], ['', 'https://example.invalid'], ['שם', null]]) {
      const content = {subject: ' היי {{firstName}} , {{courseTitle}}\n ', body, ctaLabel, ctaUrl}
      const old = before.renderEmail(content, vars)
      // Preserve the frozen original renderer; only these approved numeric paints may differ.
      const replacements = {'#5b4bb7':'#4b44b8', '#ffffff':'#fdfcff', '#f6f4fb':'#f3f0f7', '#222':'#181538', '#e5e1f0':'#ddd6eb', '#777':'#544d75'}
      old.html = old.html.replace(/color:#ffffff/g, 'color:#f6f4fa')
        .replace(/#[\da-f]+/gi, color => replacements[color] || color)
      assert.deepEqual(renderEmail(content, vars), old)
    }
})

test('standalone typography, layout and local cascade preserve the historical base outside approved palette mappings', async () => {
  const { compile } = await import('stylis')
  const { embeddedEmailTokens } = await import('../scripts/embed-email-tokens.mjs')
  const before = await baseModule('unsubscribe-view', 'app/emails/unsubscribe/view.ts')
  const styles = async module => (await module.successResponse().text()).match(/<style>([\s\S]*?)<\/style>/)[1]
  const old = await styles(before), current = await styles(view)
  const root = css => Object.fromEntries(compile(css).filter(node => node.type === 'rule' && node.props.includes(':root'))
    .flatMap(node => node.children.filter(child => child.type === 'decl').map(child => [child.props, child.children])))
  const oldRoot = root(old), currentRoot = root(current)
  for (const [key, value] of Object.entries(oldRoot)) {
    if (!/#|rgba?\(/.test(value)) assert.equal(currentRoot[key], key === '--r-pill' ? 'var(--r-lg)' : value, key)
  }
  const approvedCascade = old.slice(old.indexOf('[data-dark]'))
    .replaceAll('--water:var(--green)', '--water:var(--water-on-paper)')
    .replaceAll('--accent-text:var(--terra)', '--accent-text:var(--link-accent-paper)')
    .replaceAll('--link-accent:var(--terra)', '--link-accent:var(--link-accent-paper)')
    .replace('a:hover{color:var(--terra)}', 'a:hover{color:var(--on-night)}')
    .replaceAll('var(--terra)', 'var(--link-accent)')
    .replaceAll('#f6d09c', '#f8d6a2')
    .replaceAll('#a57c56', '#b98a52')
  assert.equal(current.slice(current.indexOf('[data-dark]'))
    .replaceAll('var(--unsubscribe-button-hover)', '#f8d6a2')
    .replaceAll('var(--unsubscribe-button-outline)', '#b98a52'), approvedCascade)
  assert.equal(read('app/email-page-tokens.generated.ts'), embeddedEmailTokens(read('app/tokens.css')))
  assert.throws(() => embeddedEmailTokens(':root{--bad:</style>}'), /Unsafe/)
  assert.doesNotMatch(read('app/emails/unsubscribe/view.ts'), /readFile|node:fs|fetch\(/)
})

test('numeric email adapter matches independent base values and shared semantic roles', async () => {
  const { emailColors } = await import('../emails/color-tokens.ts')
  const { compile } = await import('stylis')
  // Approved Cosmic Amethyst baseline, independent of both migrated owners.
  assert.deepEqual(emailColors, {link:'#4b44b8', button:'#4b44b8', onButton:'#f6f4fa', background:'#f3f0f7', surface:'#fdfcff', text:'#181538', divider:'#ddd6eb', muted:'#544d75'})
  const tokens = Object.fromEntries(compile(read('app/tokens.css')).find(node => node.type === 'rule' && node.props.includes(':root'))
    .children.filter(node => node.type === 'decl').map(node => [node.props, node.children]))
  function resolve(key, seen = new Set()) {
    assert.ok(tokens[key], key)
    assert.ok(!seen.has(key), key)
    return tokens[key].replace(/var\((--[\w-]+)\)/g, (_, role) => resolve(role, new Set([...seen, key])))
  }
  for (const [role, value] of Object.entries(emailColors))
    assert.equal(resolve('--email-' + role.replace(/[A-Z]/g, ch => '-' + ch.toLowerCase())), value, role)
  assert.equal(resolve('--unsubscribe-button-hover'), '#f8d6a2')
  assert.equal(resolve('--unsubscribe-button-outline'), '#b98a52')

  const luminance = hex => {
    const rgb = hex.slice(1).match(/../g).map(x => parseInt(x, 16) / 255)
      .map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
    return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722
  }
  const ratio = (a, b) => {
    const [lo, hi] = [luminance(a), luminance(b)].sort((x, y) => x - y)
    return (hi + 0.05) / (lo + 0.05)
  }
  for (const surface of [emailColors.background, emailColors.surface]) {
    for (const ink of [emailColors.text, emailColors.muted, emailColors.link]) {
      assert.ok(ratio(ink, surface) >= 4.5, `${ink} on ${surface} is ${ratio(ink, surface).toFixed(2)}`)
    }
  }
  assert.ok(ratio(emailColors.onButton, emailColors.button) >= 4.5, 'button label on indigo fill')
})
