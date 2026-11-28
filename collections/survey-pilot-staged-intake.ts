import { acceptAnswer, freezeSurvey, type Answer } from './survey-pilot'
import { validStagedOptions, type StagedAnswer, type StagedSurveyBasis } from './survey-pilot-staged-report'

type Enrollment = Parameters<typeof acceptAnswer>[3]
type Stage = StagedAnswer['phase']
type Input = Readonly<{phase: unknown; score: unknown; optionId?: unknown}>
type Result = {ok:true; answer: StagedAnswer} | {ok:false; reason:'invalid'|'unavailable'|'duplicate'}

/** Pure synthetic intake contract; server must resolve the current grant and persist atomically. */
export function acceptStagedSurveyAnswer(
  basis: StagedSurveyBasis, openPhase: Stage|null, existing: readonly StagedAnswer[],
  enrollment: Enrollment, input: Input,
): Result {
  const survey = freezeSurvey(basis.survey)
  const {phase, score, optionId} = input
  if (!validStagedOptions(basis.duringOptions) ||
      (phase !== 'before' && phase !== 'during' && phase !== 'after') ||
      typeof score !== 'number' || !Number.isInteger(score) || score < 1 || score > 5 ||
      (optionId !== undefined && (phase !== 'during' || typeof optionId !== 'number' ||
        !basis.duringOptions.includes(optionId)))) return {ok:false,reason:'invalid'}

  if (phase !== openPhase || enrollment.active !== true || enrollment.courseId !== survey.courseId ||
      enrollment.cohortId !== survey.cohortId || !survey.eligibleEnrollmentIds.includes(enrollment.id)) {
    return {ok:false,reason:'unavailable'}
  }
  const sameCourse = existing.filter(row => row.courseId === survey.courseId)
  if (phase !== 'during') {
    const endpoints = sameCourse.filter((row): row is Extract<StagedAnswer,{phase:Answer['phase']}> => row.phase !== 'during')
    const result = acceptAnswer(survey,{before:openPhase==='before',after:openPhase==='after'},endpoints,enrollment,{phase,score})
    return result.ok ? {ok:true,answer:Object.freeze({...result.answer,courseId:survey.courseId})} : result
  }
  if (sameCourse.some(row => row.versionId === survey.versionId && row.cohortId === survey.cohortId &&
      row.enrollmentId === enrollment.id && row.phase === 'during')) return {ok:false,reason:'duplicate'}
  return {ok:true,answer:Object.freeze({phase,score,
    ...(typeof optionId === 'number' ? {optionId} : {}),
    courseId:survey.courseId,cohortId:survey.cohortId,versionId:survey.versionId,enrollmentId:enrollment.id})}
}
