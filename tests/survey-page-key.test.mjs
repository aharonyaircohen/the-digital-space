import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {dirname, resolve} from 'node:path'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const pagePath = resolve(__dirname, '..', 'app/(learner)/learn/[courseId]/survey/page.tsx')
const pageSource = readFileSync(pagePath, 'utf8')

test('survey page passes key={stage} to CourseSurvey for remount on stage change', () => {
  // The component should have a key prop based on stage so that a stage change remounts the form
  assert.match(pageSource, /<CourseSurvey[^>]*\bkey=\{stage\}/, 'CourseSurvey must have key={stage}')
})