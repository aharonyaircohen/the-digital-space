import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {dirname, resolve} from 'node:path'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const courseSurveyPath = resolve(__dirname, '../app/(learner)/_components/course-survey.tsx')
const courseSurveySource = readFileSync(courseSurveyPath, 'utf8')

test('CourseSurvey submit handler returns early in preview mode without fetch', () => {
  // Check that the submit function has a preview branch that returns before fetch
  assert.match(courseSurveySource, /if \(preview\) \{[\s\S]*?setThanks\(true\)[\s\S]*?return[\s\S]*?\}/)
  // Verify fetch is only in the non-preview branch
  const fetchIndex = courseSurveySource.indexOf("fetch('/admin/api/survey-submit'")
  const previewBranchIndex = courseSurveySource.indexOf('if (preview)')
  assert.ok(previewBranchIndex !== -1, 'Preview branch should exist')
  assert.ok(fetchIndex > previewBranchIndex, 'fetch should be after the preview branch check')
  // Ensure the preview branch returns/continues without fetch
  assert.match(courseSurveySource, /if \(preview\) \{[\s\S]*?setTimeout\([\s\S]*?setThanks\(true\)[\s\S]*?return/)
})