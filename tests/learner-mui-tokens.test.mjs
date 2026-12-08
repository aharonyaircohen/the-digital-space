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
  for (const [mode, tokens] of Object.entries({ dark: root, light })) {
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

test('MUI augmentation retains the complete original generated palette and CSS channels', () => {
  // Independent pre-migration inputs; includes omitted light dark/light shades.
  const original = {
    light: { palette: {
      primary: { main: '#8c482b', contrastText: '#f6eddc' },
      background: { default: '#efe9db', paper: '#efe9db' },
      text: { primary: '#182b24', secondary: '#4d625a' }, divider: '#dcd4c2', error: { main: '#8c482b' },
    } },
    dark: { palette: {
      primary: { main: '#f1b875', dark: '#d49a58', contrastText: '#1a140a' },
      background: { default: '#101b18', paper: '#efe9db' },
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
