export const readinessCourseSlug = 'masa-banishima'
export type ReadinessEvidence = {
  courseSlug: string
  cohortStartsAt: Date | null
  courseStartsAt: Date | null
  approvedStartsAt: Date | null
  approvedAt: Date | null
  approvedByActiveAdmin: boolean
  invalidatedAt: Date | null
}
const instant = (date: Date | null) => date instanceof Date && Number.isFinite(+date) ? +date : null

/** An opening date may be in the future; approval authorizes pre-course notices too. */
export function validReadiness(evidence: ReadinessEvidence, now = new Date()): boolean {
  const date = instant(evidence.cohortStartsAt), approved = instant(evidence.approvedAt)
  return evidence.courseSlug === readinessCourseSlug && date !== null
    && date === instant(evidence.courseStartsAt) && date === instant(evidence.approvedStartsAt)
    && approved !== null && approved <= +now && evidence.approvedByActiveAdmin
    && evidence.invalidatedAt === null
}
