export type Phase = 'before' | 'after'
export type SurveySpec = Readonly<{
  versionId: number
  courseId: number
  cohortId: number
  question: string
  eligibleEnrollmentIds: readonly number[]
}>
export type Answer = Readonly<{ versionId: number; cohortId: number; enrollmentId: number; phase: Phase; score: number }>
type Result = { ok: true; answer: Answer } | { ok: false; reason: 'duplicate' | 'unavailable' | 'invalid' }

const id = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const validPhase = (value: unknown): value is Phase => value === 'before' || value === 'after'
const validScore = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5

export function freezeSurvey(spec: SurveySpec): SurveySpec {
  const { versionId, courseId, cohortId, question, eligibleEnrollmentIds } = spec
  if (![versionId, courseId, cohortId].every(id) || !question.trim() ||
      !eligibleEnrollmentIds.length || !eligibleEnrollmentIds.every(id) ||
      new Set(eligibleEnrollmentIds).size !== eligibleEnrollmentIds.length) throw new Error('Invalid survey basis')
  return Object.freeze({ versionId, courseId, cohortId, question: question.trim(),
    eligibleEnrollmentIds: Object.freeze([...eligibleEnrollmentIds]) })
}

/** The caller must provide current enrollment eligibility from the server and persist atomically. */
export function acceptAnswer(
  survey: SurveySpec, open: Readonly<Record<Phase, boolean>>, existing: readonly Answer[],
  enrollment: Readonly<{ id: number; courseId: number; cohortId: number; active: boolean }>,
  input: Readonly<{ phase: unknown; score: unknown }>,
): Result {
  const { phase, score } = input
  if (!validPhase(phase) || !validScore(score)) return { ok: false, reason: 'invalid' }
  if (enrollment.active !== true || enrollment.courseId !== survey.courseId || enrollment.cohortId !== survey.cohortId ||
      open[phase] !== true || !survey.eligibleEnrollmentIds.includes(enrollment.id)) {
    return { ok: false, reason: 'unavailable' }
  }
  if (existing.some(row => row.versionId === survey.versionId && row.cohortId === survey.cohortId && row.enrollmentId === enrollment.id && row.phase === phase)) {
    return { ok: false, reason: 'duplicate' }
  }
  return { ok: true, answer: Object.freeze({ versionId: survey.versionId, cohortId: survey.cohortId, enrollmentId: enrollment.id, phase, score }) }
}

/** Input rows must belong to the same version/cohort as the supplied survey. */
export function summarizeSurvey(survey: SurveySpec, answers: readonly Answer[]) {
  const eligible = new Set(survey.eligibleEnrollmentIds)
  const before = new Map<number, number>()
  const after = new Map<number, number>()
  for (const row of answers) {
    if (row.versionId !== survey.versionId || row.cohortId !== survey.cohortId || !eligible.has(row.enrollmentId) || !validPhase(row.phase) || !validScore(row.score)) {
      throw new Error('Out-of-basis survey answer')
    }
    const target = row.phase === 'before' ? before : after
    if (target.has(row.enrollmentId)) throw new Error('Duplicate persisted survey answer')
    target.set(row.enrollmentId, row.score)
  }
  const average = (scores: readonly number[]) => scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null
  const pairs = [...before].flatMap(([enrollmentId, score]) => {
    const later = after.get(enrollmentId)
    return later === undefined ? [] : [[score, later]]
  })
  return {
    before: { answered: before.size, eligible: eligible.size, average: average([...before.values()]) },
    after: { answered: after.size, eligible: eligible.size, average: average([...after.values()]) },
    paired: { count: pairs.length, beforeAverage: average(pairs.map(([score]) => score)),
      afterAverage: average(pairs.map(([, score]) => score)) },
  }
}
