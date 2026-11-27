import assert from 'node:assert/strict'
import {test} from 'node:test'
import {courseBrandForSyntheticFixture as brand, courseBrandForPreset} from '../staging/course-brand-preset.ts'

type Input = Parameters<typeof brand>[0]
test('absent and non-fixture settings always use the neutral platform preset', () => {
  const neutral = {preset:'platform-neutral', palette:'neutral', mark:'platform', cover:'none'}
  for (const input of [undefined, null, {id:1,title:'דממה חיה'}, {id:2,preset:'indigo-lines'},
    {kind:'persisted-course',preset:'deep-green-ripple'}, {kind:'synthetic-course-presentation'}]) {
    assert.deepEqual(brand(input as unknown as Input),neutral)
  }
})

test('two explicitly supplied synthetic presets yield only distinct frozen local tokens', () => {
  const kind = 'synthetic-course-presentation'
  const a = brand({kind,preset:'deep-green-ripple'})
  const b = brand({kind,preset:'indigo-lines'})
  assert.deepEqual(a, {preset:'deep-green-ripple',palette:'deep-green-mint',mark:'ripple',cover:'horizon-ripple'})
  assert.deepEqual(b, {preset:'indigo-lines',palette:'muted-indigo',mark:'linework',cover:'abstract-geometry'})
  assert.equal(brand({kind,preset:'deep-green-ripple'}),a)
  assert.ok(Object.isFrozen(a) && Object.isFrozen(b) && Object.isFrozen(brand()))
})

test('malformed or unrecognized selection cannot enter the returned asset or palette', () => {
  for (const preset of ['constructor','__proto__','url(https://example.invalid)','not-a-preset',42,{}]) {
    assert.equal(brand({kind:'synthetic-course-presentation',preset} as unknown as Input),brand())
  }
  const extra = {kind:'synthetic-course-presentation',preset:'indigo-lines',
    mark:'https://example.invalid/asset.svg',palette:'url(https://example.invalid)'} as const
  assert.equal(brand(extra).mark,'linework')
  assert.equal(brand(extra).palette,'muted-indigo')
})


test('resolves separate persisted preset values without inference and falls back for missing or unknown records', () => {
  const before = courseBrandForPreset('indigo-lines')
  assert.equal(courseBrandForPreset('deep-green-ripple').mark, 'ripple')
  assert.equal(courseBrandForPreset('indigo-lines'), before)
  for (const value of [undefined, null, '', 'platform-neutral', 'unknown', {}, 'https://example.invalid']) {
    assert.equal(courseBrandForPreset(value).preset, 'platform-neutral')
  }
})
