import { acceptAnswer, summarizeSurvey, type Answer, type Phase, type SurveySpec } from '../collections/survey-pilot'

type Actor = Readonly<{ userId: number; role: 'learner' | 'admin' }>
type Enrollment = Readonly<{ id: number; userId: number; courseId: number; cohortId: number; active: boolean }>
type Assignment = Readonly<{ id: number; survey: SurveySpec; phase: Phase; open: boolean }>
type Submission = { ok: true } | { ok: false; reason: 'unavailable' | 'invalid' | 'duplicate' }

export interface SurveyTransaction {
  /** Resolve and lock matching assignments and current enrollment for this server actor. */
  resolveSubmission(assignmentId: number, userId: number): Promise<{assignment: Assignment; enrollment: Enrollment} | null>
  /** Enforce one row per (assignment_id, enrollment_id) atomically; report uniqueness conflict. */
  insertOnce(assignmentId: number, answer: Answer): Promise<'inserted' | 'duplicate'>
}
export interface SurveyStorage {
  /** Resolve and insert in one transaction coordinated with assignment closure and revocation. */
  transaction<T>(work: (tx: SurveyTransaction) => Promise<T>): Promise<T>
  /** Return only a published bound basis and its rows for an authorized admin. */
  resolveAdminReport(versionId: number, userId: number): Promise<{survey: SurveySpec; answers: readonly Answer[]} | null>
}

const positiveId = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0

/** Internal adapter boundary. Actor must come from the existing trusted session, never request JSON. */
export async function submitSurveyAnswer(
  store: SurveyStorage, actor: Actor | null, input: {assignmentId: unknown; score: unknown},
): Promise<Submission> {
  if (actor?.role !== 'learner' || !positiveId(actor.userId)) return { ok: false, reason: 'unavailable' }
  const assignmentId = input.assignmentId
  if (typeof assignmentId !== 'number' || !positiveId(assignmentId)) return { ok: false, reason: 'unavailable' }
  return store.transaction<Submission>(async tx => {
    const context = await tx.resolveSubmission(assignmentId, actor.userId)
    if (!context || context.assignment.id !== assignmentId || context.enrollment.userId !== actor.userId) {
      return { ok: false, reason: 'unavailable' }
    }
    const {assignment, enrollment} = context
    const {survey, phase, open} = assignment
    const accepted = acceptAnswer(survey, {before: phase === 'before' && open, after: phase === 'after' && open}, [],
      enrollment, {phase, score: input.score})
    if (!accepted.ok) return accepted
    const result = await tx.insertOnce(assignment.id, accepted.answer)
    return result === 'inserted' ? { ok: true } : { ok: false, reason: 'duplicate' }
  })
}

export async function readSurveyReport(store: SurveyStorage, actor: Actor | null, versionId: number) {
  if (actor?.role !== 'admin' || !positiveId(actor.userId) || !positiveId(versionId)) return null
  const report = await store.resolveAdminReport(versionId, actor.userId)
  return report?.survey.versionId === versionId ? summarizeSurvey(report.survey, report.answers) : null
}
