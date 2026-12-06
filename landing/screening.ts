import type {ScreeningConfig} from './screening-config.ts'
import type {ScreeningTokenPayload} from './screening-token.ts'

export const screeningRecordCollection = 'course-screenings' as const
export const screeningCourseSlug = 'masa-banishima' as const

export type ScreeningAnswersResult =
  | {ok: true; anyYes: boolean}
  | {ok: false}

export type ScreeningRecordData = {
  outcome: 'passed' | 'stopped'
  wordingVersion: string
  slug: typeof screeningCourseSlug
}

export type ScreeningRecordCreateArgs = {
  collection: typeof screeningRecordCollection
  overrideAccess: true
  data: ScreeningRecordData
}

export type ScreeningRecordCreate = (args: ScreeningRecordCreateArgs) => Promise<{id: number | string}>

export type ScreeningRecordFindArgs = {
  collection: typeof screeningRecordCollection
  id: number
  overrideAccess: true
  depth: 0
}

export type ScreeningRecordDocument = {
  id?: number | string
  outcome?: unknown
  wordingVersion?: unknown
  slug?: unknown
}

export type ScreeningRecordFindByID = (
  args: ScreeningRecordFindArgs,
) => Promise<ScreeningRecordDocument | null | undefined>

function isFormData(value: unknown): value is FormData {
  return !!value && typeof value === 'object' && typeof (value as FormData).entries === 'function'
}

// Answers are checked and then discarded. Only whether any answer was "yes"
// leaves this function; the answer map itself is never retained or returned.
export function parseScreeningAnswers(formData: FormData, config: ScreeningConfig): ScreeningAnswersResult {
  if (!isFormData(formData) || !config || typeof config !== 'object') return {ok: false}
  if (typeof config.version !== 'string' || config.version.length === 0) return {ok: false}
  if (!Array.isArray(config.questions) || config.questions.length === 0) return {ok: false}

  const expected = new Set<string>()
  for (const question of config.questions) {
    if (!question || typeof question.id !== 'string' || question.id.length === 0) return {ok: false}
    const field = `answer_${question.id}`
    if (expected.has(field)) return {ok: false}
    expected.add(field)
  }

  let versionSeen = false
  let anyYes = false
  const answered = new Set<string>()

  for (const [name, value] of formData.entries()) {
    if (typeof value !== 'string') return {ok: false}
    if (name === 'version') {
      if (versionSeen || value !== config.version) return {ok: false}
      versionSeen = true
      continue
    }
    if (!expected.has(name) || answered.has(name)) return {ok: false}
    if (value !== 'yes' && value !== 'no') return {ok: false}
    answered.add(name)
    if (value === 'yes') anyYes = true
  }

  if (!versionSeen || answered.size !== expected.size) return {ok: false}
  return {ok: true, anyYes}
}

// Persists only the outcome, wording version and course slug. No answers,
// IP address, user agent, email or other personal data is ever included.
export async function recordScreeningOutcome(
  anyYes: boolean,
  config: ScreeningConfig,
  create: ScreeningRecordCreate,
): Promise<number | string> {
  const record = await create({
    collection: screeningRecordCollection,
    overrideAccess: true,
    data: {
      outcome: anyYes ? 'stopped' : 'passed',
      wordingVersion: config.version,
      slug: screeningCourseSlug,
    },
  })
  return record.id
}

// A token is only redeemed against a passed record for the same wording
// version and course. Missing records and database errors fail closed.
export async function verifyScreeningRecord(
  tokenPayload: ScreeningTokenPayload,
  findByID: ScreeningRecordFindByID,
): Promise<boolean> {
  if (!tokenPayload || typeof tokenPayload !== 'object') return false
  if (!Number.isSafeInteger(tokenPayload.recordId) || tokenPayload.recordId <= 0) return false
  if (typeof tokenPayload.version !== 'string' || tokenPayload.version.length === 0) return false
  if (typeof findByID !== 'function') return false

  let record: ScreeningRecordDocument | null | undefined
  try {
    record = await findByID({
      collection: screeningRecordCollection,
      id: tokenPayload.recordId,
      overrideAccess: true,
      depth: 0,
    })
  } catch {
    return false
  }

  if (!record || typeof record !== 'object') return false
  return record.outcome === 'passed'
    && record.wordingVersion === tokenPayload.version
    && record.slug === screeningCourseSlug
}
