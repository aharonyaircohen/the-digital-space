import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const bytes = file => readFileSync(new URL('../' + file, import.meta.url))
const css = read('app/tokens.css')

function declaration(name, scope = ':root') {
  const block = css.match(new RegExp(`${scope.replace(/[[\]]/g, '\\$&')}\\{([\\s\\S]*?)\\}`))[1]
  const value = block.match(new RegExp(`${name}\\s*:\\s*([^;]+);`))?.[1]
  assert.ok(value, `${scope} ${name}`)
  return value.trim()
}

function luminance(hex) {
  const n = hex.replace('#', '')
  const rgb = [0, 2, 4].map(i => parseInt(n.slice(i, i + 2), 16) / 255)
  const lin = rgb.map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}
function contrast(a, b) {
  const [lo, hi] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (hi + 0.05) / (lo + 0.05)
}
function geometry(file) {
  const paths = [...read(file).matchAll(/\sd="([^"]+)"/g)].map(match => match[1])
  return { count: paths.length, sha: createHash('sha256').update(paths.join('')).digest('hex') }
}

test('Option 2 Cosmic Amethyst shell, paper and accent tokens are canonical', () => {
  for (const [name, value] of Object.entries({
    '--night': '#090c1c', '--night-2': '#16153a', '--night-3': '#060713',
    '--on-night': '#f6f4fa', '--on-night-muted': '#b9b3d6',
    '--paper': '#ede8f6', '--paper-2': '#ffffff', '--ink': '#141033',
    '--ink-muted': '#474069', '--line-paper': '#d3c8e8', '--line-paper-ui': '#706794',
    '--gold': '#fbbf24', '--on-gold': '#181004',
    '--violet-accent-light': '#6d28d9', '--violet-accent-dark': '#c4a3ff',
    '--water': '#c4a3ff', '--water-on-paper': '#6d28d9',
    '--marketing-action-ink': 'var(--on-gold)', '--indigo-link': '#4b44b8', '--link-accent-paper': '#6d28d9',
  })) assert.equal(declaration(name), value, name)
  assert.equal(declaration('--line'), 'rgba(196,163,255,.28)')
  assert.equal(declaration('--night', '[data-dark]'), '#090c1c')
  assert.equal(declaration('--night-2', '[data-dark]'), '#16153a')
})

test('shared hero and gold CTA gradients are declared once and consumed', () => {
  assert.match(declaration('--hero-gradient'), /radial-gradient\(ellipse at 80% 15%,var\(--hero-glow-gold\),transparent 46%\)/)
  assert.match(declaration('--hero-gradient'), /radial-gradient\(ellipse at 16% 12%,var\(--hero-glow-violet\),transparent 58%\)/)
  assert.match(declaration('--hero-gradient'), /linear-gradient\(135deg,var\(--hero-deep-1\) 0%,var\(--hero-deep-2\) 50%,var\(--hero-deep-3\) 100%\)/)
  assert.equal(declaration('--hero-glow-gold'), 'rgba(244,195,125,.20)')
  assert.equal(declaration('--hero-glow-violet'), 'rgba(155,93,229,.44)')
  assert.equal(declaration('--cta-gradient'), 'linear-gradient(135deg,#fbbf24 0%,#e08e36 100%)')
  const design = read('public/courses/masa-banishima/design.css')
  const site = read('site/site.css')
  assert.match(design, /\.hero\{[^}]*background:var\(--hero-gradient\)/)
  assert.match(site, /\.site-hero-shade\{[^}]*background:var\(--hero-gradient\)/)
  // The mobile override used to drop the shared gradient; its compact
  // single-declaration form must consume the exact same token.
  assert.match(site, /\.site-hero-shade\{background:var\(--hero-gradient\)\}/)
  assert.match(design, /\.primary\{background-color:var\(--gold\);background-image:var\(--cta-gradient\)/)
  assert.match(site, /\.site-button\{[^}]*background-color:var\(--gold\);background-image:var\(--cta-gradient\);color:var\(--on-gold\)!important/)
  assert.match(site, /\.site-button-secondary\{background:transparent/)
  // Filled CTA ink stays readable at both ends of the gold gradient.
  assert.ok(contrast('#181004', '#fbbf24') >= 4.5)
  assert.ok(contrast('#181004', '#e08e36') >= 4.5)
})

test('Cosmic Amethyst text and control pairs meet WCAG AA in both schemes', () => {
  const pairs = [
    ['#f6f4fa', '#090c1c'], ['#b9b3d6', '#090c1c'],
    ['#f6f4fa', '#16153a'], ['#b9b3d6', '#16153a'],
    ['#f6f4fa', '#060713'], ['#b9b3d6', '#060713'],
    ['#fbbf24', '#090c1c'], ['#181004', '#fbbf24'],
    ['#c4a3ff', '#090c1c'], ['#6d28d9', '#ede8f6'],
    ['#141033', '#ede8f6'], ['#474069', '#ede8f6'],
    ['#4b44b8', '#ede8f6'], ['#4b44b8', '#ffffff'],
    ['#f6f4fa', '#4b44b8'],
  ]
  for (const [fg, bg] of pairs)
    assert.ok(contrast(fg, bg) >= 4.5, `${fg} on ${bg} is ${contrast(fg, bg).toFixed(2)}:1`)
  for (const bg of ['#ede8f6', '#ffffff'])
    assert.ok(contrast('#706794', bg) >= 3, `#706794 border on ${bg}`)
})

test('mark and icon keep exact three-wave geometry with new cosmic paint', () => {
  const expected = { count: 2, sha: '8e73c0a7a19a4bd9e828782cb88239c2054c337c06156f3d737f87637538276d' }
  for (const file of ['app/icon.svg', 'public/courses/masa-banishima/mark.svg']) {
    assert.deepEqual(geometry(file), expected, file)
    const svg = read(file)
    assert.match(svg, /<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#121138"\/><stop offset="1" stop-color="#4c2280"\/><\/linearGradient>/)
    assert.match(svg, /fill="url\(#bg\)"/)
    assert.match(svg, /stroke="#f4c37d" stroke-width="3"/)
    assert.match(svg, /stroke="#c4a3ff" stroke-width="1\.6"/)
    assert.doesNotMatch(svg, /#192923|#9fbea8|#f0b46b/i)
  }
})

test('hero artwork keeps every path and layer while dropping forest green', () => {
  const { count, sha } = geometry('public/courses/masa-banishima/hero.svg')
  assert.equal(count, 135)
  assert.equal(sha, 'c9fbc7052935733b621d09110cd770357e5aa7bc201f4591aff4f07155f802d5')
  const hero = read('public/courses/masa-banishima/hero.svg')
  for (const hex of ['#10211e', '#263e34', '#192c27', '#345c50', '#749985', '#a9b49a',
    '#507c65', '#2d5146', '#304b3b', '#3a5140', '#425640', '#1a3026', '#8fa58c',
    '#132820', '#8d9c6e', '#b2b299']) {
    assert.doesNotMatch(hero, new RegExp(hex, 'i'), `${hex} must not survive`)
  }
  assert.match(hero, /stop-color="#2a1b5e"/)
  assert.match(hero, /stroke="url\(#contour\)"/)
  assert.match(hero, /stroke="url\(#gold\)"/)
})

test('regenerated rasters keep their container formats and dimensions', () => {
  const ico = bytes('public/favicon.ico')
  assert.equal(ico.readUInt16LE(0), 0)
  assert.equal(ico.readUInt16LE(2), 1)
  assert.equal(ico.readUInt16LE(4), 4)
  let offset = 6
  for (const size of [16, 32, 48, 256]) {
    assert.equal(ico[offset] || 256, size)
    const len = ico.readUInt32LE(offset + 8)
    const at = ico.readUInt32LE(offset + 12)
    assert.ok(len > 8, `ICO payload ${size} declares a truncated length`)
    assert.ok(at >= 6 && at + len <= ico.length, `ICO payload ${size} points outside the file`)
    assert.equal(ico.subarray(at, at + 8).toString('hex'), '89504e470d0a1a0a', `PNG payload ${size}`)
    offset += 16
  }
  const jpg = bytes('public/courses/masa-banishima/social-card.jpg')
  assert.equal(jpg[0], 0xff)
  assert.equal(jpg[1], 0xd8)
  let i = 2
  while (i < jpg.length) {
    if (jpg[i] !== 0xff) { i++; continue }
    const marker = jpg[i + 1]
    i += 2
    if (marker === 0xd8 || marker === 0xd9) continue
    const length = jpg.readUInt16BE(i)
    if (marker === 0xc0 || marker === 0xc2) {
      assert.equal(jpg.readUInt16BE(i + 3), 630)
      assert.equal(jpg.readUInt16BE(i + 5), 1200)
      return
    }
    i += length
  }
  assert.fail('no JPEG frame found')
})
