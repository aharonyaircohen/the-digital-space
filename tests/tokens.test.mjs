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
    '--gold', '--on-gold', '--water', '--green', '--terra', '--focus', '--focus-on-paper',
    '--font-heading', '--font-body', '--fs-h1', '--header-h', '--header-h-shrunk',
    '--r-md', '--r-pill', '--sh-header', '--ease', '--t-med',
    '--reading', '--lh-body',
  ]) {
    assert.match(tokens, new RegExp(name.replace(/-/g, '\\-') + '\\s*:'))
  }
  assert.match(tokens, /--night:\s*#101b18/)
  assert.match(tokens, /--paper:\s*#efe9db/)
  assert.match(tokens, /--gold:\s*#f1b875/)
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
  assert.match(tokens, /:root\{[^}]*--marketing-line:rgba\(195,218,201,\.22\);/)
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

test('shared token pairs meet WCAG AA contrast (4.5:1)', () => {
  const pairs = [
    ['#f6eddc', '#101b18'],
    ['#b9c7b9', '#101b18'],
    ['#f1b875', '#101b18'],
    ['#1a140a', '#f1b875'],
    ['#182b24', '#efe9db'],
    ['#4d625a', '#efe9db'],
    ['#9dbba7', '#101b18'],
    ['#8c482b', '#efe9db'],
  ]
  for (const [a, b] of pairs) {
    assert.ok(contrast(a, b) >= 4.5, `${a} on ${b} is ${contrast(a, b).toFixed(2)}`)
  }
})

test('paper UI border and focus tokens meet 3:1 contrast', () => {
  const pairs = [
    ['#766e5f', '#efe9db'],
    ['#8c482b', '#efe9db'],
    ['#4d625a', '#efe9db'],
    ['#f1b875', '#101b18'],
  ]
  for (const [a, b] of pairs) {
    assert.ok(contrast(a, b) >= 3, `${a} on ${b} is ${contrast(a, b).toFixed(2)}`)
  }
  assert.match(tokens, /--line-paper-ui:\s*#766e5f/)
  assert.match(tokens, /--focus-on-paper:\s*#8c482b/)
  assert.match(tokens, /--focus:\s*#f1b875/)
  assert.match(tokens, /--focus-on-shell:\s*var\(--gold\)/)
  assert.match(tokens, /\[data-light\]\{[\s\S]*?--focus-on-shell:var\(--focus-on-paper\)/)
  assert.match(tokens, /\[data-light\]\{[\s\S]*?--water:var\(--green\)/)
  assert.doesNotMatch(tokens, /--line-paper-ui:\s*#dcd4c2/)
})
