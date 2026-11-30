export const stages = ['before', 'after'] as const
export type Stage = typeof stages[number]
export const scores = [1, 2, 3, 4, 5]
export const scaleBounds = {min: 0, max: 10} as const
export const defaultScale = {min: 1, max: 5} as const

export type ScaleQuestion = {kind: 'scale'; label: string; low: string; high: string; min?: number; max?: number; required?: boolean; key?: string}
export type TextQuestion = {kind: 'text'; label: string; help?: string; required?: boolean; key?: string}
export type ChoiceQuestion = {kind: 'choice'; label: string; options: string[]; placeholder?: string; required?: boolean; key?: string}
export type Question = ScaleQuestion | TextQuestion | ChoiceQuestion
export type Answer = number | string | null
export type Envelope = {title?: string | null; intro?: string | null; thanks?: string | null; submitLabel?: string | null}

export const defaultQuestions: Question[] = [
  {kind: 'scale', label: 'עד כמה את/ה מרגיש/ה בטוח/ה בידע שלך בנושא הקורס?', low: 'כלל לא', high: 'במידה רבה מאוד'},
]

export const defaultEnvelope = {
  before: {title: 'סקר לפני תחילת הקורס', intro: '', thanks: '', submitLabel: 'שליחת הסקר'},
  after: {title: 'סקר לאחר סיום הקורס', intro: '', thanks: '', submitLabel: 'שליחת הסקר'},
} as const

export function scaleRange(question: Pick<ScaleQuestion, 'min' | 'max'>) {
  const min = question.min ?? defaultScale.min
  const max = question.max ?? defaultScale.max
  return {min, max, scores: Array.from({length: max - min + 1}, (_, i) => min + i)}
}

export function questionRequired(question: Question) {
  if (typeof question.required === 'boolean') return question.required
  return question.kind === 'scale'
}

export function resolveEnvelope(stage: Stage, envelope?: Envelope | null) {
  const fallback = defaultEnvelope[stage]
  return {
    title: envelope?.title?.trim() || fallback.title,
    intro: envelope?.intro?.trim() || '',
    thanks: envelope?.thanks?.trim() || '',
    submitLabel: envelope?.submitLabel?.trim() || fallback.submitLabel,
  }
}

export function validStage(value: unknown): value is Stage {
  return value === 'before' || value === 'after'
}

function validText(value: unknown, max: number) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max
}

function validScaleBounds(min: unknown, max: unknown) {
  const lo = min === undefined ? defaultScale.min : min
  const hi = max === undefined ? defaultScale.max : max
  return typeof lo === 'number' && typeof hi === 'number' && Number.isInteger(lo) && Number.isInteger(hi)
    && lo >= scaleBounds.min && hi <= scaleBounds.max && lo < hi
}

function validChoiceOptions(value: unknown): value is string[] {
  return Array.isArray(value) && value.length >= 2 && value.length <= 30
    && value.every(option => validText(option, 80))
    && new Set(value.map(option => option.trim())).size === value.length
}

export function validQuestions(value: unknown): value is Question[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 20
    && value.every(q => q && validText(q.label, 300) && (q.key === undefined || (typeof q.key === 'string' && q.key.length <= 80))
      && (q.required === undefined || typeof q.required === 'boolean')
      && (q.kind === 'text' ? (q.help === undefined || (typeof q.help === 'string' && q.help.length <= 300))
        : q.kind === 'choice' ? validChoiceOptions(q.options) && (q.placeholder === undefined || (typeof q.placeholder === 'string' && q.placeholder.length <= 80))
        : q.kind === 'scale' && validText(q.low, 80) && validText(q.high, 80) && validScaleBounds(q.min, q.max)))
    && value.some(q => q.kind === 'scale')
}

export function validQuestionsOrEmpty(value: unknown): value is Question[] | null | undefined {
  return value === null || value === undefined || (Array.isArray(value) && value.length === 0) || validQuestions(value)
}

export function readAnswers(questions: Question[], values: unknown): Answer[] | null {
  if (!Array.isArray(values) || values.length !== questions.length) return null
  const result: Answer[] = []
  for (const [i, question] of questions.entries()) {
    const value = values[i]
    const required = questionRequired(question)
    if (question.kind === 'scale') {
      if (value === null || value === undefined || value === '') {
        if (required) return null
        result.push(null)
        continue
      }
      if (typeof value !== 'number' || !scaleRange(question).scores.includes(value)) return null
      result.push(value)
    } else if (question.kind === 'choice') {
      if (value === null || value === undefined || value === '') {
        if (required) return null
        result.push(null)
        continue
      }
      if (typeof value !== 'string' || !question.options.includes(value)) return null
      result.push(value)
    } else {
      if (typeof value !== 'string' || value.length > 2000) return null
      const text = value.trim() || null
      if (required && !text) return null
      result.push(text)
    }
  }
  return result
}

export function surveyGates(required: boolean, beforeResolved: boolean, afterOpen: boolean, afterSubmitted: boolean) {
  return {showBefore: !beforeResolved, allowSkip: !required && !beforeResolved, showAfter: afterOpen && !afterSubmitted}
}

export function afterSurveyOpen(completed: boolean, opensAt: Date | string | null | undefined, now: Date = new Date()) {
  if (completed) return true
  if (!opensAt) return false
  const date = opensAt instanceof Date ? opensAt : new Date(opensAt)
  return !Number.isNaN(date.getTime()) && now >= date
}

export function submissionStatus(
  state: ReturnType<typeof surveyGates> & {beforeResolved: boolean; afterSubmitted: boolean}, stage: Stage, skip: boolean,
) {
  if (stage === 'before' ? state.beforeResolved : state.afterSubmitted) return 'replay'
  if (stage === 'after' && (!state.showAfter || state.showBefore)) return 'forbidden'
  if (skip && (stage !== 'before' || !state.allowSkip)) return 'forbidden'
  return 'new'
}

export function surveyLearner(actor: {role: string; disabled?: boolean | null} | null | undefined) {
  return actor?.role === 'learner' && !actor.disabled
}

export type PreviewStage = 'before' | 'after' | null

/**
 * Determines whether preview mode is active and which stage to preview.
 * Only test users (role learner, not disabled, testUser === true) can use preview mode.
 * Returns the preview stage ('before' | 'after') or null if preview is not active.
 */
export function resolvePreviewStage(
  previewParam: string | null | undefined,
  user: {role?: string | null; disabled?: boolean | null; testUser?: boolean | null} | null | undefined,
): PreviewStage {
  if (!user || user.role !== 'learner' || user.disabled || user.testUser !== true) {
    return null
  }
  if (previewParam === 'before' || previewParam === 'after') {
    return previewParam
  }
  return null
}

export function surveyEvent(stage: Stage, userId: number, courseId: number) {
  const type = stage === 'before' ? 'survey_before_submitted' : 'survey_after_submitted'
  return {type, key: `${type}:${userId}:${courseId}`}
}

export function pairKey(question: Question) {
  const explicit = question.key?.trim()
  if (explicit) return explicit
  return question.kind === 'scale' ? `scale:${question.label}` : ''
}

function compatiblePair(before: Question, after: Question) {
  if (before.kind === 'scale' && after.kind === 'scale') {
    return (before.min ?? defaultScale.min) === (after.min ?? defaultScale.min)
      && (before.max ?? defaultScale.max) === (after.max ?? defaultScale.max)
  }
  return before.kind === after.kind
}

export function pairQuestions(before: Question[], after: Question[]) {
  if (before === after) {
    return {pairs: before.map((question, index) => ({key: pairKey(question), beforeIndex: index, afterIndex: index})),
      beforeOnly: [], afterOnly: []}
  }

  const afterByKey = new Map<string, number[]>()
  after.forEach((question, index) => {
    const key = pairKey(question)
    if (!key) return
    afterByKey.set(key, [...(afterByKey.get(key) ?? []), index])
  })
  const used = new Set<number>()
  const unpairedBefore = new Set<number>()
  const pairs: {key: string; beforeIndex: number; afterIndex: number}[] = []
  before.forEach((question, index) => {
    const key = pairKey(question)
    const match = key ? afterByKey.get(key)?.find(item => !used.has(item) && compatiblePair(question, after[item])) : undefined
    if (match === undefined) unpairedBefore.add(index)
    else {
      used.add(match)
      pairs.push({key, beforeIndex: index, afterIndex: match})
    }
  })
  // Older stored snapshots predate stable keys. Pair their scale questions by
  // identical label and range, keeping a key from whichever side has one.
  for (const beforeIndex of unpairedBefore) {
    const question = before[beforeIndex]
    if (question.kind !== 'scale' || question.key?.trim()) continue
    const match = after.findIndex((candidate, afterIndex) => !used.has(afterIndex)
      && candidate.kind === 'scale' && candidate.label === question.label && compatiblePair(question, candidate))
    if (match === -1) continue
    used.add(match)
    pairs.push({key: pairKey(after[match]), beforeIndex, afterIndex: match})
    unpairedBefore.delete(beforeIndex)
  }
  pairs.sort((a, b) => a.beforeIndex - b.beforeIndex)
  const beforeOnly = before.map((_, index) => index).filter(index => unpairedBefore.has(index))
  const afterOnly = after.map((_, index) => index).filter(index => !used.has(index))
  return {pairs, beforeOnly, afterOnly}
}

export type ReportRow = {name: string; email: string; before: Answer[] | null; after: Answer[] | null}
const average = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null

function scaleComparison(question: ScaleQuestion, rows: ReportRow[], beforeIndex: number, afterIndex: number) {
  const range = scaleRange(question)
  const before: number[] = []
  const after: number[] = []
  const pairedBefore: number[] = []
  const pairedAfter: number[] = []
  for (const row of rows) {
    const a = row.before?.[beforeIndex]
    const b = row.after?.[afterIndex]
    if (typeof a === 'number') before.push(a)
    if (typeof b === 'number') after.push(b)
    if (typeof a === 'number' && typeof b === 'number') {
      pairedBefore.push(a)
      pairedAfter.push(b)
    }
  }
  const comparison = (left: number[], right: number[]) => {
    const first = average(left)
    const second = average(right)
    return {before: first, after: second, delta: first === null || second === null ? null : second - first}
  }
  const distribution = (values: number[]) => range.scores.map(score => values.filter(value => value === score).length)
  return {kind: 'scale' as const, label: question.label, scores: range.scores, pairedCount: pairedBefore.length,
    all: comparison(before, after), paired: comparison(pairedBefore, pairedAfter),
    beforeDistribution: distribution(before), afterDistribution: distribution(after)}
}

export function surveyReport(beforeQuestions: Question[], rows: ReportRow[], afterQuestions: Question[] = beforeQuestions) {
  const before = rows.filter(row => row.before).length
  const after = rows.filter(row => row.after).length
  const rate = (count: number) => rows.length ? count / rows.length : null
  const {pairs, beforeOnly, afterOnly} = pairQuestions(beforeQuestions, afterQuestions)

  const questions = [
    ...pairs.map(pair => {
      const question = beforeQuestions[pair.beforeIndex]
      if (question.kind !== 'scale' || afterQuestions[pair.afterIndex].kind !== 'scale') {
        const answers = rows.flatMap(row => {
          const left = row.before?.[pair.beforeIndex]
          const right = row.after?.[pair.afterIndex]
          return left || right ? [{name: row.name, email: row.email, before: left ?? null, after: right ?? null}] : []
        })
        return {kind: question.kind, label: question.label, pairKey: pair.key, answers}
      }
      return {...scaleComparison(question, rows, pair.beforeIndex, pair.afterIndex), pairKey: pair.key}
    }),
    ...beforeOnly.map(index => {
      const question = beforeQuestions[index]
      if (question.kind === 'scale') {
        return {...scaleComparison(question, rows, index, -1), stage: 'before' as const}
      }
      const answers = rows.flatMap(row => {
        const value = row.before?.[index]
        return value ? [{name: row.name, email: row.email, before: value, after: null}] : []
      })
      return {kind: question.kind, label: question.label, stage: 'before' as const, answers}
    }),
    ...afterOnly.map(index => {
      const question = afterQuestions[index]
      if (question.kind === 'scale') {
        return {...scaleComparison(question, rows, -1, index), stage: 'after' as const}
      }
      const answers = rows.flatMap(row => {
        const value = row.after?.[index]
        return value ? [{name: row.name, email: row.email, before: null, after: value}] : []
      })
      return {kind: question.kind, label: question.label, stage: 'after' as const, answers}
    }),
  ]

  return {
    eligible: rows.length, before: {count: before, rate: rate(before)}, after: {count: after, rate: rate(after)},
    questions,
  }
}
