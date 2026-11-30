import assert from 'node:assert/strict'
import test from 'node:test'
import {
  emptySurveyValues, missingSurveyAnswers, readSurveyAnswers, surveyErrors, surveyPayload,
  surveyProgress, surveySummaryHeading, surveyValueError,
} from '../app/(learner)/_components/course-survey-form.ts'
import {readAnswers} from '../surveys/domain.ts'
import {masaClosingQuestions, masaOpeningQuestions} from '../surveys/masa-cycle2.ts'
import {
  continueAfterClosingSurvey, continueSurvey, focusSurveyComparisonIfRequested, SURVEY_COMPARISON_HASH,
} from '../app/(learner)/_components/course-survey-navigation.ts'

const scale = (required) => ({kind: 'scale', label: 'דירוג', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required})
const choice = (required) => ({kind: 'choice', label: 'בחירה', options: ['כן', 'לא'], placeholder: 'בחירה', required})
const text = (required) => ({kind: 'text', label: 'הערה', help: 'בקצרה', required})

test('required scale rejects an empty value but a zero is a real answer', () => {
  assert.deepEqual(surveyValueError(scale(true), null), {code: 'scale', message: 'נא לבחור דירוג'})
  assert.deepEqual(surveyValueError(scale(true), undefined), {code: 'scale', message: 'נא לבחור דירוג'})
  assert.deepEqual(surveyValueError(scale(true), 11), {code: 'scale', message: 'נא לבחור דירוג'})
  assert.equal(surveyValueError(scale(true), 0), null)
  assert.equal(surveyValueError(scale(true), 10), null)
  assert.deepEqual(missingSurveyAnswers([scale(true)], [null]), [
    {index: 0, label: 'דירוג', code: 'scale', message: surveyErrors.scale},
  ])
  assert.deepEqual(missingSurveyAnswers([scale(true)], [0]), [])
})

test('optional scale and choice yield null but blank text yields an empty string', () => {
  const questions = [scale(false), choice(false), text(false)]
  const values = emptySurveyValues(questions)
  assert.deepEqual(values, [null, '', ''])
  assert.equal(surveyValueError(questions[0], 0), null)
  assert.deepEqual(missingSurveyAnswers(questions, values), [])
  assert.deepEqual(readSurveyAnswers(questions, values), [null, null, ''])
  assert.deepEqual(readSurveyAnswers(questions, [0, 'לא', '  תודה  ']), [0, 'לא', 'תודה'])
})

test('required choice and text use the Hebrew field messages in the summary', () => {
  const questions = [choice(true), text(true)]
  assert.deepEqual(surveyValueError(questions[0], ''), {code: 'choice', message: 'נא לבחור אפשרות'})
  assert.deepEqual(surveyValueError(questions[0], 'אולי'), {code: 'choice', message: 'נא לבחור אפשרות'})
  assert.deepEqual(surveyValueError(questions[1], '   '), {code: 'text', message: 'נא למלא את השדה'})
  assert.equal(surveyValueError(questions[0], 'כן'), null)
  assert.equal(surveyValueError(questions[1], 'היי'), null)
  assert.equal(surveySummaryHeading, 'לא ניתן לשלוח עדיין. יש להשלים את השאלות החובה:')
  assert.deepEqual(missingSurveyAnswers(questions, ['', '']).map(issue => issue.label), ['בחירה', 'הערה'])
  assert.deepEqual(missingSurveyAnswers(questions, ['כן', 'היי']), [])
})

test('progress counts answers including a zero and only shows for five or more questions', () => {
  const five = [scale(false), choice(false), text(false), scale(false), text(false)]
  const values = emptySurveyValues(five)
  assert.deepEqual(surveyProgress(five, values), {
    answered: 0, total: 5, show: true, percent: 0, label: 'נענו 0 מתוך 5',
  })
  values[0] = 0
  values[1] = 'כן'
  values[4] = '   '
  assert.deepEqual(surveyProgress(five, values), {
    answered: 2, total: 5, show: true, percent: 40, label: 'נענו 2 מתוך 5',
  })
  assert.equal(surveyProgress(five.slice(0, 4), values.slice(0, 4)).show, false)

  const fixture = emptySurveyValues(masaOpeningQuestions)
  assert.equal(surveyProgress(masaOpeningQuestions, fixture).total, 10)
  fixture[0] = 0
  fixture[9] = 'הערה'
  assert.deepEqual(surveyProgress(masaOpeningQuestions, fixture), {
    answered: 2, total: 10, show: true, percent: 20, label: 'נענו 2 מתוך 10',
  })
})

test('the payload keeps the agreed fields and an answer per question', () => {
  const questions = [scale(true), choice(false), text(true)]
  assert.deepEqual(surveyPayload({courseId: 7, stage: 'before', version: 'v1', questions,
    values: [0, '', '  תודה  '], skip: false}), {
    courseId: 7, stage: 'before', version: 'v1', answers: [0, null, 'תודה'], skip: false,
  })
  assert.deepEqual(surveyPayload({courseId: 7, stage: 'after', version: 'v2', questions,
    values: [null, '', ''], skip: true}), {
    courseId: 7, stage: 'after', version: 'v2', answers: [null, null, ''], skip: true,
  })
})

test('continuing after the closing survey refreshes server data, not just the hash', () => {
  const calls = []
  const router = {push: href => calls.push(['push', href]), refresh: () => calls.push(['refresh'])}
  continueAfterClosingSurvey(router, 42)
  assert.deepEqual(calls, [['push', `/learn/42${SURVEY_COMPARISON_HASH}`], ['refresh']])
  assert.ok(calls.some(([method]) => method === 'refresh'))

  // The thanks-screen המשך button shares this handler for the closing stage.
  calls.length = 0
  continueSurvey(router, 'after', 42)
  assert.deepEqual(calls, [['push', `/learn/42${SURVEY_COMPARISON_HASH}`], ['refresh']])
  calls.length = 0
  continueSurvey(router, 'before', 42)
  assert.deepEqual(calls, [['refresh']])
})

test('the comparison section is scrolled to and focused only when its hash is present', () => {
  const calls = []
  const section = {
    scrollIntoView: options => calls.push(['scrollIntoView', options]),
    focus: options => calls.push(['focus', options]),
  }
  assert.equal(focusSurveyComparisonIfRequested('', section), false)
  assert.equal(focusSurveyComparisonIfRequested('#other', section), false)
  assert.equal(focusSurveyComparisonIfRequested('#other', null), false)
  assert.deepEqual(calls, [])
  assert.equal(focusSurveyComparisonIfRequested(SURVEY_COMPARISON_HASH, section), true)
  assert.deepEqual(calls, [
    ['scrollIntoView', {block: 'start', behavior: 'smooth'}],
    ['focus', {preventScroll: true}],
  ])
  assert.equal(focusSurveyComparisonIfRequested(SURVEY_COMPARISON_HASH, null), false)
})

test('comparison scroll honors reduced motion and tolerates missing or throwing matchMedia', () => {
  const originalMatchMedia = globalThis.matchMedia
  const hadMatchMedia = Object.prototype.hasOwnProperty.call(globalThis, 'matchMedia')
  const scrollOptions = () => {
    const scrolled = []
    const section = {
      scrollIntoView: options => scrolled.push(options),
      focus: () => {},
    }
    assert.equal(focusSurveyComparisonIfRequested(SURVEY_COMPARISON_HASH, section), true)
    assert.equal(scrolled.length, 1)
    return scrolled[0]
  }
  try {
    globalThis.matchMedia = query => {
      assert.equal(query, '(prefers-reduced-motion: reduce)')
      return {matches: true}
    }
    assert.deepEqual(scrollOptions(), {block: 'start', behavior: 'auto'})

    globalThis.matchMedia = () => ({matches: false})
    assert.deepEqual(scrollOptions(), {block: 'start', behavior: 'smooth'})

    globalThis.matchMedia = () => { throw new Error('matchMedia unavailable') }
    assert.deepEqual(scrollOptions(), {block: 'start', behavior: 'smooth'})

    delete globalThis.matchMedia
    assert.deepEqual(scrollOptions(), {block: 'start', behavior: 'smooth'})
  } finally {
    if (hadMatchMedia) globalThis.matchMedia = originalMatchMedia
    else delete globalThis.matchMedia
  }
})

test('real masa payloads send blank text as empty strings accepted by readAnswers', () => {
  for (const [stage, questions] of [['before', masaOpeningQuestions], ['after', masaClosingQuestions]]) {
    const values = emptySurveyValues(questions)
    questions.forEach((question, index) => {
      if (question.kind === 'scale') values[index] = index % 11
    })
    assert.ok(values.includes(0))
    const payload = surveyPayload({courseId: 42, stage, version: 'synthetic', questions, values, skip: false})
    const indexesOf = (kind) => questions.flatMap((question, index) => question.kind === kind ? [index] : [])
    const scales = indexesOf('scale')
    const texts = indexesOf('text')
    const choices = indexesOf('choice')
    assert.ok(scales.length > 0 && texts.length > 0)
    for (const index of texts) assert.equal(payload.answers[index], '')
    for (const index of choices) assert.equal(payload.answers[index], null)
    const parsed = readAnswers(questions, payload.answers)
    assert.ok(Array.isArray(parsed), `${stage} payload should pass the server validator`)
    assert.equal(parsed.length, questions.length)
    assert.equal(parsed[scales[0]], 0)
    for (const index of [...texts, ...choices]) assert.equal(parsed[index], null)
  }
})
