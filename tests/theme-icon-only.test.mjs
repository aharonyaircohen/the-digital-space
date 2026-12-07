import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { assertSnapshot, expectedAttr } = require('../ops/qa/theme-icon-only.cjs')

const source = readFileSync(new URL('../app/(learner)/_components/learner-theme.tsx', import.meta.url), 'utf8')

test('theme control is icon-only with per-state Hebrew accessible names', () => {
  assert.match(source, /aria-label="ערכת צבעים"/, 'group keeps Hebrew aria-label')
  assert.doesNotMatch(source, /<Box component="span"[\s\S]*?>\{choice\.label\}<\/Box>/, 'no visible label span')
  assert.match(
    source,
    /aria-label=\{`\$\{choice\.label\}\$\{selected \? ', נבחר' : ', לא נבחר'\}`\}/,
    'radio name announces Hebrew label and selected state',
  )
  assert.match(source, /title=\{choice\.label\}/, 'title keeps Hebrew label')
  for (const label of ['לפי המכשיר', 'בהיר', 'כהה']) {
    assert.ok(source.includes(`label: '${label}'`), `missing mode ${label}`)
  }
  assert.match(source, /aria-checked=\{selected\}/)
  assert.match(source, /minWidth: 44, minHeight: 44/)
  assert.match(source, /persistChoice\(next\.value\)/)
  assert.match(source, /setMode\(next\.value\)/)
  assert.match(source, /tdspace-preview-theme/)
})

test('helper treats system as checked mode but compares attr to effective scheme', () => {
  assert.equal(expectedAttr('light', undefined), 'light')
  assert.equal(expectedAttr('dark', undefined), 'dark')
  assert.equal(expectedAttr('system', 'dark'), 'dark')
  assert.equal(expectedAttr('system', 'light'), 'light')
  assert.throws(() => expectedAttr('system', undefined), /systemEffective/)

  const base = {
    attr: 'dark',
    stored: 'system',
    cookie: 'system',
    groups: [{
      radios: [
        { mode: 'system', checked: true, ariaLabel: 'לפי המכשיר, נבחר', title: 'לפי המכשיר', text: '', width: 44, height: 44, visible: true, disabled: false },
        { mode: 'light', checked: false, ariaLabel: 'בהיר, לא נבחר', title: 'בהיר', text: '', width: 44, height: 44, visible: true, disabled: false },
        { mode: 'dark', checked: false, ariaLabel: 'כהה, לא נבחר', title: 'כהה', text: '', width: 44, height: 44, visible: true, disabled: false },
      ],
    }],
  }

  assert.deepEqual(assertSnapshot(base, 'system', 'ctx', 'dark'), [])
  assert.ok(assertSnapshot({ ...base, attr: 'light' }, 'system', 'ctx', 'dark').some((p) => p.includes('attr=light expected=dark')))
  assert.ok(assertSnapshot({ ...base, stored: 'dark' }, 'system', 'ctx', 'dark').some((p) => p.includes('stored=dark expected=system')))
  assert.ok(assertSnapshot({ ...base, cookie: 'dark' }, 'system', 'ctx', 'dark').some((p) => p.includes('cookie=dark expected=system')))

  const lightEffective = { ...base, attr: 'light' }
  assert.deepEqual(assertSnapshot(lightEffective, 'system', 'ctx', 'light'), [])
  assert.ok(assertSnapshot(lightEffective, 'system', 'ctx', 'dark').some((p) => p.includes('attr=light expected=dark')))
})
