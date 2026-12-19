import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const tokens = readFileSync(join(root, 'app/tokens.css'), 'utf8')
const design = readFileSync(join(root, 'public/courses/masa-banishima/design.css'), 'utf8')

test('tokens.css defines the shared U2 custom properties', () => {
  for (const name of [
    '--night', '--night-2', '--night-3', '--on-night', '--on-night-muted', '--line',
    '--paper', '--paper-2', '--ink', '--ink-muted', '--line-paper', '--line-paper-ui',
    '--gold', '--on-gold', '--water', '--water-on-paper', '--green', '--terra',
    '--link-accent-paper', '--focus', '--focus-on-paper', '--night-hover', '--night-edge',
    '--font-heading', '--font-body', '--fs-h1', '--header-h', '--header-h-shrunk',
    '--r-md', '--r-pill', '--sh-header', '--ease', '--t-med',
    '--reading', '--lh-body',
  ]) {
    assert.match(tokens, new RegExp(name.replace(/-/g, '\\-') + '\\s*:'))
  }
  assert.match(tokens, /--night:\s*#090c1c/)
  assert.match(tokens, /--paper:\s*#ede8f6/)
  assert.match(tokens, /--gold:\s*#fbbf24/)
  assert.match(tokens, /--header-h:\s*64px/)
  assert.match(tokens, /--frame:\s*1120px/)
})

test('design.css consumes tokens and keeps landing-specific metrics', () => {
  assert.match(design, /--dark:\s*var\(--night-2\)/)
  assert.match(design, /--pale:\s*var\(--on-night\)/)
  assert.match(design, /--soft:\s*var\(--on-night-muted\)/)
  assert.match(design, /--frame:\s*1220px/)
  assert.match(design, /--mast-height:\s*76px/)
  assert.match(design, /--line:\s*var\(--marketing-line\)/)
  assert.match(tokens, /:root\{[^}]*--marketing-line:rgba\(196,163,255,\.22\);/)
  assert.match(tokens, /\[data-light\]\{[^}]*--marketing-line:var\(--line-paper\);/)
  assert.doesNotMatch(design, /--frame:\s*1120px/)
  assert.doesNotMatch(design, /--mast-height:\s*64px/)
})

function luminance(hex) {
  const n = hex.replace('#', '')
  const rgb = [0, 2, 4].map(i => parseInt(n.slice(i, i + 2), 16) / 255)
  const lin = rgb.map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

function contrast(a, b) {
  const [lo, hi] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (hi + 0.05) / (lo + 0.05)
}

test('explicit [data-dark] matches the approved Cosmic Amethyst shell exactly', () => {
  const dark = tokens.match(/\[data-dark\]\{([\s\S]*?)\}/)[1]
  for (const [name, value] of Object.entries({
    '--night': '#090c1c', '--night-2': '#16153a', '--night-3': '#060713',
    '--night-hover': '#241a52',
  })) assert.match(dark, new RegExp(`${name}:\\s*${value.replace(/[#.]/g, '\\$&')}`), name)
  assert.match(dark, /--night-edge:rgba\(196,163,255,\.28\)/)
})

test('shared token pairs meet WCAG AA contrast (4.5:1)', () => {
  const pairs = [
    ['#f6f4fa', '#090c1c'], ['#b9b3d6', '#090c1c'],
    ['#f6f4fa', '#16153a'], ['#b9b3d6', '#16153a'],
    ['#f6f4fa', '#060713'], ['#b9b3d6', '#060713'],
    ['#fbbf24', '#090c1c'], ['#181004', '#fbbf24'],
    ['#c4a3ff', '#090c1c'], ['#c4a3ff', '#16153a'], ['#c4a3ff', '#060713'],
    ['#141033', '#ede8f6'], ['#141033', '#ffffff'],
    ['#474069', '#ede8f6'], ['#474069', '#ffffff'],
    ['#6d28d9', '#ede8f6'], ['#6d28d9', '#ffffff'], ['#6d28d9', '#ede8f6'],
    ['#f6f4fa', '#6d28d9'],
  ]
  for (const [a, b] of pairs) {
    assert.ok(contrast(a, b) >= 4.5, `${a} on ${b} is ${contrast(a, b).toFixed(2)}`)
  }
})

test('light link/focus and paper control border meet their WCAG thresholds', () => {
  for (const [a, b] of [['#706794', '#ede8f6'], ['#706794', '#ffffff'], ['#fbbf24', '#090c1c']]) {
    assert.ok(contrast(a, b) >= 3, `${a} on ${b} is ${contrast(a, b).toFixed(2)}`)
  }
  assert.ok(contrast('#6d28d9', '#ede8f6') >= 4.5, 'light link/focus is AA text on paper')
  assert.match(tokens, /--line-paper-ui:\s*#706794/)
  assert.match(tokens, /--focus-on-paper:\s*#6d28d9/)
  assert.match(tokens, /--link-accent-paper:\s*#6d28d9/)
  assert.match(tokens, /--focus:\s*#fbbf24/)
  assert.match(tokens, /--focus-on-shell:\s*var\(--gold\)/)
  assert.match(tokens, /\[data-light\]\{[\s\S]*?--focus-on-shell:var\(--focus-on-paper\)/)
  assert.match(tokens, /\[data-light\]\{[\s\S]*?--water:var\(--water-on-paper\)/)
  assert.match(tokens, /\[data-light\]\{[\s\S]*?--link-accent:var\(--link-accent-paper\)/)
  assert.doesNotMatch(tokens, /--line-paper-ui:\s*#dcd4c2/)
})

test('no olive/forest palette hexes remain in the canonical token owner', () => {
  for (const hex of ['#101b18', '#1a2924', '#0b1511', '#14231d', '#07100c', '#efe9db',
    '#f7f2e7', '#182b24', '#4d625a', '#dcd4c2', '#766e5f', '#f1b875', '#d49a58',
    '#9dbba7', '#395c4d', '#936513', '#254847', '#153b36']) {
    assert.doesNotMatch(tokens, new RegExp(hex, 'i'), `${hex} must not survive the palette shift`)
  }
  // Semantically warm errors are the only retained legacy hue.
  for (const match of tokens.matchAll(/--terra:\s*(#[0-9a-f]{6})/gi))
    assert.equal(match[1].toLowerCase(), '#8c482b')
})
