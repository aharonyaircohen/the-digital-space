import assert from 'node:assert/strict'
import test from 'node:test'
import {defaultQuestions, pairQuestions, questionRequired, readAnswers, resolveEnvelope, resolvePreviewStage, scaleRange, submissionStatus, surveyEvent, surveyGates, surveyLearner, surveyReport, validQuestions} from '../surveys/domain.ts'
import {masaClosingEnvelope, masaClosingQuestions, masaOpeningEnvelope, masaOpeningQuestions, surveyDisplayName} from '../surveys/masa-cycle2.ts'

const questions = [...defaultQuestions, {kind: 'text', label: 'משוב'}]
const row = (before, after) => ({name: 'לומד', email: 'learner@example.invalid', before, after})
test('survey reports separate paired improvement from all respondents and count distributions', () => {
  const report = surveyReport(questions, [row([1, 'שלום'], [3, null]), row([5, null], null), row(null, [2, null])])
  assert.deepEqual(report.before, {count: 2, rate: 2 / 3})
  assert.deepEqual(report.after, {count: 2, rate: 2 / 3})
  const [scale, text] = report.questions
  assert.deepEqual(scale.paired, {before: 1, after: 3, delta: 2})
  assert.deepEqual(scale.all, {before: 3, after: 2.5, delta: -0.5})
  assert.deepEqual(scale.beforeDistribution, [1, 0, 0, 0, 1])
  assert.deepEqual(scale.afterDistribution, [0, 1, 1, 0, 0])
  assert.equal(text.answers[0].before, 'שלום')
})
test('survey reports empty and unpaired values without substituting zero', () => {
  const empty = surveyReport(questions, [])
  assert.equal(empty.before.rate, null)
  assert.deepEqual(empty.questions[0].paired, {before: null, after: null, delta: null})
  const single = surveyReport(questions, [row([1, null], null)])
  assert.deepEqual(single.questions[0].all, {before: 1, after: null, delta: null})
})
test('required and optional before gates and completion after gate', () => {
  assert.deepEqual(surveyGates(true, false, false, false), {showBefore: true, allowSkip: false, showAfter: false})
  assert.equal(surveyGates(false, false, false, false).allowSkip, true)
  assert.deepEqual(surveyGates(false, true, true, false), {showBefore: false, allowSkip: false, showAfter: true})
  assert.equal(surveyGates(true, true, true, true).showAfter, false)
})
test('survey validates types and refuses non-learners and disabled users', () => {
  assert.ok(validQuestions(questions))
  assert.equal(validQuestions([{kind: 'scale', label: 'שאלה', low: '', high: 'הרבה'}]), false)
  assert.deepEqual(readAnswers(questions, [5, '  ']), [5, null])
  assert.equal(readAnswers(questions, [6, 'משוב']), null)
  assert.equal(readAnswers(questions, ['5', 'משוב']), null)
  assert.ok(surveyLearner({role: 'learner', disabled: false}))
  assert.equal(surveyLearner({role: 'learner', disabled: true}), false)
  assert.ok(!surveyLearner({role: 'admin'}))
  assert.ok(!surveyLearner(null))
})
test('a draft opening survey rejects new submissions while the closing survey stays open', () => {
  const state = {beforeResolved: false, afterSubmitted: false, showBefore: false, allowSkip: false, showAfter: true}
  assert.equal(submissionStatus(state, 'before', false), 'forbidden')
  assert.equal(submissionStatus(state, 'before', true), 'forbidden')
  assert.equal(submissionStatus(state, 'after', false), 'new')
  assert.equal(submissionStatus({...state, beforeResolved: true}, 'before', false), 'replay')
  assert.equal(submissionStatus({...state, showBefore: true}, 'after', false), 'forbidden')
})

test('preview mode is only for enrolled test learners with an exact preview param', () => {
  const testUser = {role: 'learner', disabled: false, testUser: true}
  assert.equal(resolvePreviewStage('before', testUser), 'before')
  assert.equal(resolvePreviewStage('after', testUser), 'after')
  assert.equal(resolvePreviewStage('before', {role: 'learner', disabled: false, testUser: false}), null)
  assert.equal(resolvePreviewStage('before', {role: 'learner', disabled: true, testUser: true}), null)
  assert.equal(resolvePreviewStage('before', {role: 'admin', disabled: false, testUser: true}), null)
  assert.equal(resolvePreviewStage('evil', testUser), null)
  assert.equal(resolvePreviewStage(null, testUser), null)
})

test('once-ever event key is stable across retries and scoped by stage, learner and course', () => {
  const first = surveyEvent('before', 1, 2)
  assert.deepEqual(first, {type: 'survey_before_submitted', key: 'survey_before_submitted:1:2'})
  assert.deepEqual(surveyEvent('before', 1, 2), first)
  assert.equal(surveyEvent('after', 1, 2).key, 'survey_after_submitted:1:2')
  assert.notEqual(surveyEvent('before', 2, 2).key, first.key)
  assert.notEqual(surveyEvent('before', 1, 3).key, first.key)
})

test('survey stage replays are acknowledged and cannot change a resolved submission', () => {
  const state = {beforeResolved: true, afterSubmitted: false, ...surveyGates(true, true, true, false)}
  assert.equal(submissionStatus(state, 'before', false), 'replay')
  assert.equal(submissionStatus(state, 'after', false), 'new')
  assert.equal(submissionStatus(state, 'after', true), 'forbidden')
  assert.equal(submissionStatus({...state, afterSubmitted: true, showAfter: false}, 'after', false), 'replay')
})

test('scale ranges default to 1–5 and accept a 0–10 scale', () => {
  assert.deepEqual(scaleRange({}), {min: 1, max: 5, scores: [1, 2, 3, 4, 5]})
  assert.deepEqual(scaleRange({min: 0, max: 10}).scores, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  const wide = [{kind: 'scale', label: 'הרגשה', low: 'לא טובה', high: 'טובה', min: 0, max: 10, required: false}]
  assert.ok(validQuestions(wide))
  assert.deepEqual(readAnswers(wide, [0]), [0])
  assert.deepEqual(readAnswers(wide, [10]), [10])
  assert.equal(readAnswers(wide, [11]), null)
  assert.deepEqual(readAnswers(wide, [null]), [null])
  assert.equal(readAnswers([{...wide[0], required: true}], [null]), null)
  assert.equal(validQuestions([{kind: 'scale', label: 'שאלה', low: 'א', high: 'ב', min: 0, max: 11}]), false)
  assert.equal(validQuestions([{kind: 'scale', label: 'שאלה', low: 'א', high: 'ב', min: 5, max: 5}]), false)
})

test('choice questions validate against the option list and stay optional by default', () => {
  const questions = [
    {kind: 'scale', label: 'דירוג', low: 'נמוך', high: 'גבוה'},
    {kind: 'choice', label: 'עניין בהמשך', options: ['כן', 'אולי – אשמח לשמוע פרטים', 'לא כרגע'], placeholder: 'בחירה'},
  ]
  assert.ok(validQuestions(questions))
  assert.equal(questionRequired(questions[1]), false)
  assert.deepEqual(readAnswers(questions, [3, 'כן']), [3, 'כן'])
  assert.deepEqual(readAnswers(questions, [3, '']), [3, null])
  assert.equal(readAnswers(questions, [3, 'אחר']), null)
  assert.equal(readAnswers([{...questions[1], required: true, kind: 'choice'}, questions[0]].slice(0, 1), ['']), null)
  assert.equal(validQuestions([{kind: 'choice', label: 'רק בחירה', options: ['א', 'ב']}]), false)
})

test('opening and closing question sets pair the shared rating questions by label or key', () => {
  const before = [
    {kind: 'scale', label: 'רוגע', low: 'אין', high: 'רב', min: 0, max: 10, required: false},
    {kind: 'text', label: 'עוד משהו', required: false},
  ]
  const after = [
    {kind: 'scale', label: 'רוגע', low: 'אין', high: 'רב', min: 0, max: 10, required: false},
    {kind: 'choice', label: 'בכמה מפגשים', options: ['0', '1', '2'], required: false},
    {kind: 'text', label: 'מה היית משנה', required: false},
  ]
  assert.deepEqual(pairQuestions(before, after), {pairs: [{key: 'scale:רוגע', beforeIndex: 0, afterIndex: 0}], beforeOnly: [1], afterOnly: [1, 2]})
  const report = surveyReport(before, [row([8, 'הערה'], [9, '2', 'כלום'])], after)
  assert.equal(report.questions[0].kind, 'scale')
  assert.deepEqual(report.questions[0].paired, {before: 8, after: 9, delta: 1})
  assert.equal(report.questions[0].scores.length, 11)
  assert.equal(report.questions[1].stage, 'before')
  assert.equal(report.questions[1].answers[0].before, 'הערה')
  assert.equal(report.questions[2].stage, 'after')
  assert.equal(report.questions[2].answers[0].after, '2')
  const keyed = [{kind: 'scale', label: 'אחר', low: 'א', high: 'ב', key: 'calm', min: 0, max: 10}]
  assert.equal(pairQuestions(keyed, [{...keyed[0], label: 'שם שונה'}]).pairs[0].key, 'calm')
})

test('envelope copy falls back to the current headings and submit label', () => {
  assert.deepEqual(resolveEnvelope('before', null), {title: 'סקר לפני תחילת הקורס', intro: '', thanks: '', submitLabel: 'שליחת הסקר'})
  assert.equal(resolveEnvelope('after', {title: 'דממה', submitLabel: 'שליחה'}).title, 'דממה')
  assert.equal(resolveEnvelope('after', {title: '  ', intro: 'היי'}).intro, 'היי')
})

test('masa-banishima seed questions match smoove and pair nine rating items', () => {
  assert.equal(surveyDisplayName, 'מסע בנשימה')
  assert.ok(validQuestions(masaOpeningQuestions))
  assert.ok(validQuestions(masaClosingQuestions))
  assert.equal(masaOpeningQuestions.length, 10)
  assert.equal(masaClosingQuestions.length, 17)
  const {pairs, beforeOnly, afterOnly} = pairQuestions(masaOpeningQuestions, masaClosingQuestions)
  assert.equal(pairs.length, 9)
  assert.deepEqual(pairs.map(pair => pair.key), ['physical', 'emotional', 'calm', 'body-ease', 'breath', 'clarity', 'focus', 'vitality', 'sleep'])
  assert.deepEqual(beforeOnly, [9])
  assert.equal(afterOnly.length, 8)
  for (const key of ['physical', 'emotional', 'calm', 'body-ease', 'breath', 'clarity', 'focus', 'vitality', 'sleep']) {
    assert.equal(masaOpeningQuestions.find(question => question.key === key)?.kind, 'scale')
    assert.equal(masaClosingQuestions.find(question => question.key === key)?.kind, 'scale')
  }
  assert.equal(masaOpeningQuestions[0].min, 0)
  assert.equal(masaOpeningQuestions[0].max, 10)
  assert.equal(questionRequired(masaOpeningQuestions[0]), false)
  assert.equal(masaClosingQuestions[10].kind, 'choice')
  assert.deepEqual(masaClosingQuestions[10].options, ['0', '1', '2', '3', '4', '5', '6', '7'])
  assert.match(masaClosingQuestions[10].label, /מ־7/)
  assert.equal(masaOpeningEnvelope.title, 'מסע בנשימה - שאלון פתיחה')
  assert.equal(masaClosingEnvelope.title, 'מסע בנשימה - שאלון סיום')
  assert.match(masaOpeningEnvelope.thanks, /למסע בנשימה/)
  assert.match(masaClosingEnvelope.intro, /במסע בנשימה/)
  assert.doesNotMatch(masaOpeningQuestions.map(q => q.label).join('\n'), /דממה חיה/)
  assert.doesNotMatch(masaClosingQuestions.map(q => q.label).join('\n'), /דממה חיה/)
  assert.match(masaClosingEnvelope.intro, /התשובות נשמרות במרחב הדיגיטלי/)
})

test('different rating ranges are reported separately, even with a shared pair key', () => {
  const before = [{...defaultQuestions[0], key: 'same'}]
  const after = [{...before[0], min: 0, max: 10}]
  assert.deepEqual(pairQuestions(before, after), {pairs: [], beforeOnly: [0], afterOnly: [0]})
  const report = surveyReport(before, [row([5], [10])], after)
  assert.deepEqual(report.questions.map(question => [question.stage, question.all.delta]), [['before', null], ['after', null]])
  assert.equal(report.questions[0].beforeDistribution[4], 1)
  assert.equal(report.questions[1].afterDistribution[10], 1)
  assert.equal(pairQuestions(before, [{...before[0], min: 1, max: 5}]).pairs.length, 1)
})

test('shared survey questions keep interleaved text and ratings in their original positions', () => {
  const interleaved = [defaultQuestions[0], {kind: 'text', label: 'משוב'}, {...defaultQuestions[0], label: 'דירוג נוסף'}]
  const report = surveyReport(interleaved, [row([1, 'before', 2], [3, 'after', 4])])
  assert.deepEqual(report.questions.map(question => question.label), interleaved.map(question => question.label))
  assert.deepEqual(report.questions[1].answers, [{name: 'לומד', email: 'learner@example.invalid', before: 'before', after: 'after'}])
})
