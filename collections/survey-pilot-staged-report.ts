import { freezeSurvey, summarizeSurvey, type Answer, type SurveySpec } from './survey-pilot'

export type StagedSurveyBasis = {survey: SurveySpec; duringOptions: readonly number[]}
type EarlyOrLate = Answer & Readonly<{courseId: number; optionId?: never}>
type Midpoint = Omit<Answer, 'phase'> & Readonly<{courseId: number; phase: 'during'; optionId?: number}>
export type StagedAnswer = EarlyOrLate | Midpoint

const positiveId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0

export function validStagedOptions(options: readonly number[]) {
  return options.length >= 2 && options.every(positiveId) && new Set(options).size === options.length
}

/** Pure V2 synthetic report only. V1 ingestion, identity and deployment gates are unchanged. */
export function summarizeStagedSurvey({survey: input, duringOptions}: StagedSurveyBasis, answers: readonly StagedAnswer[]) {
  const survey = freezeSurvey(input)
  if (!validStagedOptions(duringOptions)) throw Error('Invalid survey options')
  const eligible = new Set(survey.eligibleEnrollmentIds)
  const options = new Map(duringOptions.map(id => [id, 0]))
  const endpointAnswers: Answer[] = []
  const middle = new Set<number>()
  let sum = 0
  let choiceAnswered = 0
  for (const row of answers) {
    if (row.courseId !== survey.courseId || row.cohortId !== survey.cohortId ||
        row.versionId !== survey.versionId || !eligible.has(row.enrollmentId)) throw Error('Out-of-basis survey answer')
    if (row.phase !== 'during') {
      if (row.optionId !== undefined) throw Error('Choice belongs to the midpoint only')
      endpointAnswers.push(row)
      continue
    }
    if (!Number.isInteger(row.score) || row.score < 1 || row.score > 5) throw Error('Invalid midpoint score')
    if (middle.has(row.enrollmentId)) throw Error('Duplicate persisted survey answer')
    middle.add(row.enrollmentId)
    sum += row.score
    if (row.optionId !== undefined) {
      const current = options.get(row.optionId)
      if (current === undefined) throw Error('Unknown midpoint option')
      options.set(row.optionId, current + 1)
      choiceAnswered++
    }
  }
  const {before, after, paired} = summarizeSurvey(survey, endpointAnswers)
  return {
    before,
    during: { answered: middle.size, eligible: eligible.size, average: middle.size ? sum / middle.size : null },
    after,
    paired,
    duringChoice: { answered: choiceAnswered, options: [...options].map(([optionId,count]) => ({optionId,count})) },
  }
}
