export const stages = ['before', 'after'] as const
export type Stage = typeof stages[number]
export type Question = {label: string} & ({kind: 'scale'; low: string; high: string} | {kind: 'text'})
export type Answer = number | string | null
export const scores = [1, 2, 3, 4, 5]
export const defaultQuestions: Question[] = [
  {kind: 'scale', label: 'עד כמה את/ה מרגיש/ה בטוח/ה בידע שלך בנושא הקורס?', low: 'כלל לא', high: 'במידה רבה מאוד'},
]

export function validStage(value: unknown): value is Stage {
  return value === 'before' || value === 'after'
}

function validText(value: unknown, max: number) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max
}

export function validQuestions(value: unknown): value is Question[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 20 &&
    value.every(q => q && validText(q.label, 300) && (q.kind === 'text' ||
      (q.kind === 'scale' && validText(q.low, 80) && validText(q.high, 80)))) &&
    value.some(q => q.kind === 'scale')
}

export function readAnswers(questions: Question[], values: unknown): Answer[] | null {
  if (!Array.isArray(values) || values.length !== questions.length) return null
  const result: Answer[] = []
  for (const [i, question] of questions.entries()) {
    const value = values[i]
    if (question.kind === 'scale') {
      if (typeof value !== 'number' || !scores.includes(value)) return null
      result.push(value)
    } else {
      if (typeof value !== 'string' || value.length > 2000) return null
      result.push(value.trim() || null)
    }
  }
  return result
}

export function surveyGates(required: boolean, beforeResolved: boolean, afterOpen: boolean, afterSubmitted: boolean) {
  return {showBefore: !beforeResolved, allowSkip: !required && !beforeResolved, showAfter: afterOpen && !afterSubmitted}
}

// The after survey opens on first course completion, or for every enrolled learner once the
// course's optional opening date has passed.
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

export function surveyEvent(stage: Stage, userId: number, courseId: number) {
  const type = stage === 'before' ? 'survey_before_submitted' : 'survey_after_submitted'
  return {type, key: `${type}:${userId}:${courseId}`}
}

export type ReportRow = {name: string; email: string; before: Answer[] | null; after: Answer[] | null}
const average = (scores: number[]) => scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null

export function surveyReport(questions: Question[], rows: ReportRow[]) {
  const before = rows.filter(row => row.before).length
  const after = rows.filter(row => row.after).length
  const rate = (count: number) => rows.length ? count / rows.length : null

  return {
    eligible: rows.length, before: {count: before, rate: rate(before)}, after: {count: after, rate: rate(after)},
    questions: questions.map((question, i) => {
      if (question.kind === 'text') {
        const answers = rows.flatMap(row => {
          const before = row.before?.[i]
          const after = row.after?.[i]
          return before || after ? [{name: row.name, email: row.email, before, after}] : []
        })
        return {kind: 'text' as const, label: question.label, answers}
      }
      const before: number[] = []
      const after: number[] = []
      const pairedBefore: number[] = []
      const pairedAfter: number[] = []
      for (const row of rows) {
        const a = row.before?.[i]
        const b = row.after?.[i]
        if (typeof a === 'number') before.push(a)
        if (typeof b === 'number') after.push(b)
        if (typeof a === 'number' && typeof b === 'number') {
          pairedBefore.push(a)
          pairedAfter.push(b)
        }
      }
      const comparison = (left: number[], right: number[]) => {
        const a = average(left)
        const b = average(right)
        return {before: a, after: b, delta: a === null || b === null ? null : b - a}
      }
      const distribution = (values: number[]) => scores.map(score => values.filter(value => value === score).length)
      return {kind: 'scale' as const, label: question.label, pairedCount: pairedBefore.length,
        all: comparison(before, after), paired: comparison(pairedBefore, pairedAfter),
        beforeDistribution: distribution(before), afterDistribution: distribution(after)}
    }),
  }
}
