import { pairQuestions, scaleRange, type Answer, type Question } from './domain.ts'

export type SurveyComparisonPair = {
  key: string
  label: string
  min: number
  max: number
  before: number | null
  after: number | null
  beforeIndex: number
  afterIndex: number
}

export type SurveyComparison = {
  pairs: SurveyComparisonPair[]
  beforeMissing: boolean
}

type ResponseSnapshot = {questions: Question[] | null | undefined; answers: Answer[] | null | undefined}

function snapshotAnswers(snapshot: ResponseSnapshot | null | undefined) {
  if (!snapshot || !Array.isArray(snapshot.answers)) return null
  return snapshot.answers
}

function snapshotQuestions(snapshot: ResponseSnapshot | null | undefined, fallback: Question[]) {
  return Array.isArray(snapshot?.questions) && snapshot.questions.length > 0 ? snapshot.questions : fallback
}

function scaleAnswer(question: Question, value: Answer | undefined) {
  if (question.kind !== 'scale' || typeof value !== 'number') return null
  return scaleRange(question).scores.includes(value) ? value : null
}

// Builds the learner's own opening/closing comparison from stored response snapshots.
// Only paired scale questions are included; text/choice and unpaired questions are excluded.
export function buildLearnerSurveyComparison(input: {
  before: ResponseSnapshot | null
  after: ResponseSnapshot
  beforeQuestions: Question[]
  afterQuestions: Question[]
}): SurveyComparison | null {
  const afterAnswers = snapshotAnswers(input.after)
  if (!afterAnswers) return null
  const beforeAnswers = snapshotAnswers(input.before)
  // A skipped opening has no answers to show, so use the effective/current
  // opening questions instead of a stale snapshot that may predate stable keys.
  const beforeQuestions = beforeAnswers
    ? snapshotQuestions(input.before, input.beforeQuestions)
    : input.beforeQuestions
  const afterQuestions = snapshotQuestions(input.after, input.afterQuestions)
  const {pairs} = pairQuestions(beforeQuestions, afterQuestions)

  return {
    beforeMissing: !beforeAnswers,
    pairs: pairs.flatMap(pair => {
      const beforeQuestion = beforeQuestions[pair.beforeIndex]
      const afterQuestion = afterQuestions[pair.afterIndex]
      if (beforeQuestion.kind !== 'scale' || afterQuestion.kind !== 'scale') return []
      const range = scaleRange(afterQuestion)
      return [{
        key: pair.key,
        label: afterQuestion.label,
        min: range.min,
        max: range.max,
        before: beforeAnswers ? scaleAnswer(beforeQuestion, beforeAnswers[pair.beforeIndex]) : null,
        after: scaleAnswer(afterQuestion, afterAnswers[pair.afterIndex]),
        beforeIndex: pair.beforeIndex,
        afterIndex: pair.afterIndex,
      }]
    }),
  }
}
