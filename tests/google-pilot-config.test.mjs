import { test } from 'node:test'
import assert from 'node:assert/strict'
import { googlePilot, learnerReturn } from '../auth/google-config.ts'

const valid = {
  GOOGLE_LEARNER_PILOT:'1', RENDER:'true', PAYLOAD_RENDER_STAGING:'1',
  RENDER_EXTERNAL_HOSTNAME:'tdspace.onrender.com', RENDER_SERVICE_ID:'srv-dc3itaq9lscs73b26tl0',
  GOOGLE_CLIENT_ID:'123-fixture.apps.googleusercontent.com',
  GOOGLE_PILOT_TESTERS:'  One@Example.Invalid , two@example.invalid, one@example.invalid, invalid entry ',
  GOOGLE_PILOT_SESSION_GENERATION:'synthetic-generation_1',
}
function config(changes) {
  const previous = Object.fromEntries(Object.keys(valid).map(key=>[key,process.env[key]]))
  try {
    for (const [key,value] of Object.entries({...valid,...changes})) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    return googlePilot()
  } finally {
    for (const [key,value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}
test('only the expected demo with exact prerequisites enables the learner Google pilot', () => {
  assert.deepEqual(config({}), {
    origin:'https://tdspace.onrender.com', clientID:valid.GOOGLE_CLIENT_ID,
    allowlist:new Set(['one@example.invalid','two@example.invalid']),
    generation:valid.GOOGLE_PILOT_SESSION_GENERATION,
  })
  for (const [key,value] of [
    ['GOOGLE_LEARNER_PILOT',undefined], ['RENDER','false'], ['PAYLOAD_RENDER_STAGING','0'],
    ['RENDER_EXTERNAL_HOSTNAME','preview.example.invalid'], ['RENDER_SERVICE_ID','other-service'],
    ['GOOGLE_CLIENT_ID',undefined], ['GOOGLE_CLIENT_ID','synthetic-invalid-id'],
    ['GOOGLE_PILOT_TESTERS',undefined], ['GOOGLE_PILOT_TESTERS','invalid input'],
    ['GOOGLE_PILOT_SESSION_GENERATION',undefined], ['GOOGLE_PILOT_SESSION_GENERATION','too-short'],
    ['GOOGLE_PILOT_SESSION_GENERATION','x'.repeat(65)],
  ]) assert.equal(config({[key]:value}),null,key)
})
test('keeps canonical learner continuation destinations and uses library fallback for malformed or unrelated values', () => {
  for (const dest of ['/learn','/learn/12','/learn/12/34','/learn/123456789012345']) assert.equal(learnerReturn(dest),dest)
  for (const dest of [undefined,42,{},'/admin','/learn/0','/learn/01','/learn/1/2/3','/learn/12?x=1','/learn/12\n','/learn/1234567890123456']) {
    assert.equal(learnerReturn(dest),'/learn')
  }
})
