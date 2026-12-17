import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createTheme } from '@mui/material/styles'
import { learnerMuiColorSchemes } from '../app/learner-mui-tokens.ts'

const css = readFileSync(new URL('../app/tokens.css', import.meta.url), 'utf8')
const declarations = selector => Object.fromEntries([...css.match(new RegExp(`${selector}\\{([^}]+)`))[1]
  .matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, key, value]) => [key, value]))
const root = declarations(':root')
const light = { ...root, ...declarations('\\[data-light\\]') }
const dark = { ...root, ...declarations('\\[data-dark\\]') }
function resolve(tokens, role, seen = new Set()) {
  assert.ok(!seen.has(role), `cyclic token ${role}`)
  seen.add(role)
  assert.ok(tokens[role], `missing ${role}`)
  return tokens[role].replace(/var\((--[\w-]+)\)/g, (_, key) => resolve(tokens, key, new Set(seen)))
}
const roles = {
  primary: { main: '--learner-mui-primary', contrastText: '--learner-mui-on-primary' },
  background: { default: '--night', paper: '--paper' },
  text: { primary: '--on-night', secondary: '--on-night-muted' },
  divider: '--line',
  error: { main: '--learner-mui-error' },
}

test('numeric MUI seeds exactly match the semantic CSS role in each scheme', () => {
  for (const [mode, tokens] of Object.entries({ dark, light })) {
    const expected = structuredClone(roles)
    if (mode === 'dark') expected.primary.dark = '--learner-mui-primary-dark'
    function values(mapping) {
      return Object.fromEntries(Object.entries(mapping).map(([key, role]) => [key,
        typeof role === 'string' ? resolve(tokens, role) : values(role)]))
    }
    assert.deepEqual(learnerMuiColorSchemes[mode], { palette: values(expected) }, mode)
  }
  // New compatibility roles must declare both scheme mappings, even for the fixed dark-only seed.
  for (const tokens of [root, declarations('\\[data-light\\]')]) {
    for (const role of ['primary', 'on-primary', 'primary-dark', 'error']) assert.ok(tokens[`--learner-mui-${role}`])
  }
})

test('MUI augmentation retains independent light output and intended dark CSS channels', () => {
  // Independent pre-migration inputs; includes omitted light dark/light shades.
  const original = {
    light: { palette: {
      primary: { main: '#8c482b', contrastText: '#f6eddc' },
      background: { default: '#efe9db', paper: '#efe9db' },
      text: { primary: '#182b24', secondary: '#4d625a' }, divider: '#dcd4c2', error: { main: '#8c482b' },
    } },
    dark: { palette: {
      primary: { main: '#f1b875', dark: '#d49a58', contrastText: '#1a140a' },
      background: { default: '#0b1511', paper: '#efe9db' },
      text: { primary: '#f6eddc', secondary: '#b9c7b9' }, divider: 'rgba(195,218,201,.18)', error: { main: '#e08a6a' },
    } },
  }
  const build = colorSchemes => createTheme({ cssVariables: { colorSchemeSelector: 'data' }, colorSchemes })
  const before = build(original)
  const after = build(learnerMuiColorSchemes)
  // MUI creates fresh function closures per build; compare all serializable output.
  assert.deepEqual(JSON.parse(JSON.stringify(after.colorSchemes)), JSON.parse(JSON.stringify(before.colorSchemes)))
  assert.deepEqual(after.generateStyleSheets(), before.generateStyleSheets())
})

// Frozen before tuning: do not derive light acceptance from the current token owner.
const lightReference = JSON.parse(readFileSync(new URL('./fixtures/dark-tuning-light.json', import.meta.url), 'utf8'))
test('every effective light declaration remains equal to its independent reference', () => {
  // Preserve every prior color/motion/spacing value; the systemic radius change is explicit.
  assert.deepEqual(Object.fromEntries(Object.keys(lightReference).map(role => [role, resolve(light, role)])), {...lightReference, '--r-pill': '24px'})
})

function luminance(hex) {
  const rgb = hex.slice(1).match(/../g).map(x => parseInt(x, 16) / 255)
    .map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722
}
test('dark shell text, muted copy, links and focus have AA contrast at each depth', () => {
  for (const surface of ['--night', '--night-2', '--night-3']) {
    for (const ink of ['--on-night', '--on-night-muted', '--link-accent', '--focus-on-shell']) {
      const a = luminance(resolve(dark, ink)), b = luminance(resolve(dark, surface))
      assert.ok((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5, `${ink} on ${surface}`)
    }
  }
})
