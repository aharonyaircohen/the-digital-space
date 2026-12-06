import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isScreeningEnabled,
  parseScreeningConfig,
  readScreeningConfig,
  screeningConfigEnvVar,
  screeningConfigMaxRawLength,
  screeningCookieName,
  screeningPath,
  screeningStopPath,
  screeningSubmitPath,
} from '../landing/screening-config.ts'

// Synthetic copy only: these strings are invented for the test and are not
// real screening, legal or course text.
function validConfig() {
  return {
    version: 'synthetic-v1',
    draft: false,
    intro: 'פתיחה סינתטית לבדיקה בלבד.',
    questions: [
      {id: 'q1', text: 'שאלת בדיקה 1'},
      {id: 'q2', text: 'Synthetic question 2'},
    ],
    stopTitle: 'כותרת עצירה סינתטית',
    stopBody: 'גוף עצירה סינתטי לבדיקה בלבד.',
  }
}

const encode = (value) => JSON.stringify(value)
const parse = (value) => parseScreeningConfig(encode(value))
const clone = (value) => JSON.parse(JSON.stringify(value))

function assertFailure(result, error = 'invalid-shape') {
  assert.equal(result.ok, false)
  assert.equal(result.error, error)
}

test('screening routes and cookie name are fixed under the course landing path', () => {
  assert.equal(screeningPath, '/courses/masa-banishima/screening')
  assert.equal(screeningSubmitPath, '/courses/masa-banishima/screening/submit')
  assert.equal(screeningStopPath, '/courses/masa-banishima/screening/stop')
  assert.equal(screeningCookieName, 'tds-screening')
  assert.equal(screeningConfigEnvVar, 'SCREENING_CONFIG_JSON')
  assert.match(screeningCookieName, /^[A-Za-z0-9_-]+$/)
})

test('screening is disabled by default and only an explicit true enables it', () => {
  for (const env of [
    {},
    {SCREENING_ENABLED: undefined},
    {SCREENING_ENABLED: ''},
    {SCREENING_ENABLED: '   '},
    {SCREENING_ENABLED: 'false'},
    {SCREENING_ENABLED: 'FALSE'},
    {SCREENING_ENABLED: '0'},
    {SCREENING_ENABLED: 'no'},
    {SCREENING_ENABLED: 'off'},
    {SCREENING_ENABLED: 'yes'},
    {SCREENING_ENABLED: 'on'},
    {SCREENING_ENABLED: '1'},
    {SCREENING_ENABLED: 'open'},
    {SCREENING_ENABLED: 'garbage'},
    {SCREENING_ENABLED: true},
  ]) {
    assert.equal(isScreeningEnabled(env), false)
  }
  for (const value of ['true', 'TRUE', ' True ', 'TrUe']) {
    assert.equal(isScreeningEnabled({SCREENING_ENABLED: value}), true)
  }
})

test('isScreeningEnabled defaults to false for process.env when unset', (t) => {
  const previous = process.env.SCREENING_ENABLED
  t.after(() => {
    if (previous === undefined) delete process.env.SCREENING_ENABLED
    else process.env.SCREENING_ENABLED = previous
  })
  delete process.env.SCREENING_ENABLED
  assert.equal(isScreeningEnabled(), false)
  process.env.SCREENING_ENABLED = 'true'
  assert.equal(isScreeningEnabled(), true)
})

test('a complete synthetic config parses to a discriminated success', () => {
  const config = validConfig()
  assert.deepEqual(parse(config), {ok: true, value: config})
  assert.equal(parseScreeningConfig(encode(config)).ok, true)
})

test('missing or non-string raw config fails without a value', () => {
  for (const raw of [undefined, null, '', '   ', 0, false, {}, []]) {
    assertFailure(parseScreeningConfig(raw), 'missing')
  }
})

test('invalid and oversized raw config fails before shape validation', () => {
  for (const raw of ['{', 'nope', '{"version":', 'undefined']) {
    assertFailure(parseScreeningConfig(raw), 'invalid-json')
  }
  assertFailure(parseScreeningConfig('x'.repeat(screeningConfigMaxRawLength + 1)), 'too-large')
})

test('the JSON object must have exactly the six config keys', () => {
  for (const key of Object.keys(validConfig())) {
    const config = validConfig()
    delete config[key]
    assertFailure(parse(config))
  }
  assertFailure(parse({...validConfig(), extra: 'not allowed'}))
})

test('version and draft are strictly typed and bounded', () => {
  for (const version of ['', '   ', 1, null, true, 'v'.repeat(129)]) {
    assertFailure(parse({...validConfig(), version}))
  }
  assert.equal(parse({...validConfig(), version: 'v'.repeat(128)}).ok, true)
  for (const draft of ['false', 0, 1, null, {}]) {
    assertFailure(parse({...validConfig(), draft}))
  }
  assert.equal(parse({...validConfig(), draft: true}).ok, true)
})

test('intro, stop title and stop body are nonempty and capped at 4000', () => {
  for (const field of ['intro', 'stopTitle', 'stopBody']) {
    for (const value of ['', '   ', 'x'.repeat(4001), 1, null]) {
      assertFailure(parse({...validConfig(), [field]: value}))
    }
    assert.equal(parse({...validConfig(), [field]: 'א'.repeat(4000)}).ok, true)
  }
})

test('questions must be a nonempty array of at most 30 entries', () => {
  for (const questions of [undefined, null, {}, 'q1', [], 1]) {
    assertFailure(parse({...validConfig(), questions}))
  }
  assert.equal(parse({...validConfig(), questions: [{id: 'q1', text: 'one'}]}).ok, true)
  const thirty = Array.from({length: 30}, (_, index) => ({id: `q${index + 1}`, text: `Synthetic text ${index + 1}`}))
  assert.equal(parse({...validConfig(), questions: thirty}).ok, true)
  assertFailure(parse({...validConfig(), questions: [...thirty, {id: 'q31', text: 'one too many'}]}))
})

test('each question has exactly id and text', () => {
  for (const question of [null, [], {}, {id: 'q1'}, {text: 'missing id'}, {id: 'q1', text: 'ok', extra: 'no'}]) {
    assertFailure(parse({...validConfig(), questions: [question]}))
  }
})

test('question ids are unique, bounded and safe ASCII identifiers', () => {
  for (const id of ['', ' ', '1q', 'q 1', 'q.1', 'q/1', 'é', 'a'.repeat(65), 1, null]) {
    assertFailure(parse({...validConfig(), questions: [{id, text: 'Synthetic text'}]}))
  }
  for (const id of ['q', 'q1', 'Q_1-a', '_q1', 'a'.repeat(64)]) {
    assert.equal(parse({...validConfig(), questions: [{id, text: 'Synthetic text'}]}).ok, true)
  }
  assertFailure(parse({
    ...validConfig(),
    questions: [
      {id: 'q1', text: 'first'},
      {id: 'q1', text: 'duplicate'},
    ],
  }))
})

test('question text is nonempty and capped at 2000', () => {
  for (const text of ['', '   ', 'x'.repeat(2001), 1, null]) {
    assertFailure(parse({...validConfig(), questions: [{id: 'q1', text}]}))
  }
  assert.equal(parse({...validConfig(), questions: [{id: 'q1', text: 'x'.repeat(2000)}]}).ok, true)
})

test('failures never echo the raw input', () => {
  const marker = 'RAW-MARKER-DO-NOT-ECHO'
  const cases = [
    `{"version":"${marker}"`,
    encode({...validConfig(), version: marker.repeat(20)}),
    encode({...validConfig(), extra: marker}),
    encode({...validConfig(), questions: [{id: 'q1', text: marker.repeat(1000)}]}),
  ]
  for (const raw of cases) {
    const result = parseScreeningConfig(raw)
    assert.equal(result.ok, false)
    assert.equal(JSON.stringify(result).includes(marker), false)
    assert.deepEqual(Object.keys(result).sort(), ['error', 'ok'])
  }
})

test('readScreeningConfig returns config only when enabled and valid', () => {
  const config = validConfig()
  const raw = encode(config)
  assert.deepEqual(readScreeningConfig({SCREENING_ENABLED: 'true', [screeningConfigEnvVar]: raw}), config)
  assert.deepEqual(readScreeningConfig({SCREENING_ENABLED: 'TRUE', [screeningConfigEnvVar]: raw}), config)

  for (const env of [
    {},
    {SCREENING_ENABLED: 'false', [screeningConfigEnvVar]: raw},
    {SCREENING_ENABLED: 'true'},
    {SCREENING_ENABLED: 'true', [screeningConfigEnvVar]: '{'},
    {SCREENING_ENABLED: 'true', [screeningConfigEnvVar]: encode({...config, extra: 'no'})},
  ]) {
    assert.equal(readScreeningConfig(env), null)
  }

  const env = {SCREENING_ENABLED: 'true', [screeningConfigEnvVar]: raw}
  const before = clone(env)
  readScreeningConfig(env)
  assert.deepEqual(env, before)
})
