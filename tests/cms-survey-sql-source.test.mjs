import assert from 'node:assert/strict'
import test from 'node:test'
import {readSurveySQL} from '../surveys/sql-source.mjs'

test('survey SQL bootstrap reads native paths when the framework replaces global URL', async () => {
  const originalURL = globalThis.URL
  globalThis.URL = class FrameworkURL {
    constructor() {throw new Error('Framework asset URL must not reach filesystem bootstrap')}
  }
  try {
    assert.match(await readSurveySQL('phase2.sql'), /CREATE TABLE surveys/)
    assert.match(await readSurveySQL('constraints.sql'), /survey_current_revision_survey/)
    assert.throws(() => readSurveySQL('../payload.config.ts'), /Unknown survey SQL source/)
  } finally {globalThis.URL = originalURL}
})
