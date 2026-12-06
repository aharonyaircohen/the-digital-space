export const screeningPath = '/courses/masa-banishima/screening'
export const screeningSubmitPath = `${screeningPath}/submit`
export const screeningStopPath = `${screeningPath}/stop`
export const screeningCookieName = 'tds-screening'
export const screeningConfigEnvVar = 'SCREENING_CONFIG_JSON'
export const screeningConfigMaxRawLength = 128 * 1024

export type ScreeningQuestion = {
  id: string
  text: string
}

export type ScreeningConfig = {
  version: string
  draft: boolean
  intro: string
  questions: ScreeningQuestion[]
  stopTitle: string
  stopBody: string
}

export type ScreeningConfigError = 'missing' | 'too-large' | 'invalid-json' | 'invalid-shape'

export type ScreeningConfigResult =
  | {ok: true; value: ScreeningConfig}
  | {ok: false; error: ScreeningConfigError}

const configKeys = ['version', 'draft', 'intro', 'questions', 'stopTitle', 'stopBody'] as const
const questionKeys = ['id', 'text'] as const
const questionIdPattern = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/

function failure(error: ScreeningConfigError): ScreeningConfigResult {
  return {ok: false, error}
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  const actual = Object.keys(value)
  return actual.length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
}

function isText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max
}

// Off unless the environment explicitly says true. Values such as "1", "yes",
// "on" or an empty string never enable screening.
export function isScreeningEnabled(env: Record<string, string | undefined> = process.env) {
  const raw = env.SCREENING_ENABLED
  return typeof raw === 'string' && raw.trim().toLowerCase() === 'true'
}

// Strictly validates screening copy supplied as JSON. Failures never echo the
// raw input, so a bad config cannot leak its contents into logs or responses.
export function parseScreeningConfig(raw: unknown): ScreeningConfigResult {
  if (typeof raw !== 'string' || raw.trim().length === 0) return failure('missing')
  if (raw.length > screeningConfigMaxRawLength) return failure('too-large')

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return failure('invalid-json')
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return failure('invalid-shape')
  const record = parsed as Record<string, unknown>
  if (!hasExactKeys(record, configKeys)) return failure('invalid-shape')

  const {version, draft, intro, questions, stopTitle, stopBody} = record
  if (!isText(version, 128)) return failure('invalid-shape')
  if (typeof draft !== 'boolean') return failure('invalid-shape')
  if (!isText(intro, 4000) || !isText(stopTitle, 4000) || !isText(stopBody, 4000)) {
    return failure('invalid-shape')
  }
  if (!Array.isArray(questions) || questions.length < 1 || questions.length > 30) {
    return failure('invalid-shape')
  }

  const ids = new Set<string>()
  const normalizedQuestions: ScreeningQuestion[] = []
  for (const item of questions) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return failure('invalid-shape')
    const question = item as Record<string, unknown>
    if (!hasExactKeys(question, questionKeys)) return failure('invalid-shape')
    if (typeof question.id !== 'string' || !questionIdPattern.test(question.id) || ids.has(question.id)) {
      return failure('invalid-shape')
    }
    if (!isText(question.text, 2000)) return failure('invalid-shape')
    ids.add(question.id)
    normalizedQuestions.push({id: question.id, text: question.text})
  }

  return {
    ok: true,
    value: {
      version,
      draft,
      intro,
      questions: normalizedQuestions,
      stopTitle,
      stopBody,
    },
  }
}

export function readScreeningConfig(env: Record<string, string | undefined> = process.env): ScreeningConfig | null {
  if (!isScreeningEnabled(env)) return null
  const result = parseScreeningConfig(env[screeningConfigEnvVar])
  return result.ok ? result.value : null
}
