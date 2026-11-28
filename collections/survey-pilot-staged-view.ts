import type { summarizeStagedSurvey } from './survey-pilot-staged-report'

type Report = ReturnType<typeof summarizeStagedSurvey>
type Aggregate = Pick<Report,'during'|'duringChoice'>
type SyntheticAggregate = Readonly<{profile:'local-synthetic'; aggregate: Aggregate}>

const nonnegative = (n: number) => Number.isSafeInteger(n) && n >= 0
const percent = (n: number, d: number) => Math.round(n / d * 100)

/** Display contract for a synthetic-only report. No raw answers, identity or UI. */
export function stagedMidpointDisplay(input: SyntheticAggregate | null, enabled = false) {
  if (enabled !== true || input?.profile !== 'local-synthetic') return null
  const {during, duringChoice} = input.aggregate
  const {eligible, answered, average} = during
  const choiceRespondents = duringChoice.answered
  if (![eligible, answered, choiceRespondents].every(nonnegative) || answered > eligible ||
      choiceRespondents > answered || (answered === 0 ? average !== null :
       typeof average !== 'number' || !Number.isFinite(average) || average < 1 || average > 5)) return null

  const optionIds = new Set<number>()
  let recorded = 0
  for (const {optionId,count} of duringChoice.options) {
    if (!Number.isSafeInteger(optionId) || optionId < 1 || optionIds.has(optionId) ||
        !nonnegative(count) || count > choiceRespondents) return null
    optionIds.add(optionId)
    recorded += count
  }
  if (recorded !== choiceRespondents) return null

  return {
    stage: {eligible, respondents:answered, responsePercent:answered ? percent(answered,eligible) : null, average},
    choice: {respondents:choiceRespondents, options:choiceRespondents ?
      duringChoice.options.map(({optionId,count})=>({optionId,count,respondentPercent:percent(count,choiceRespondents)})) : []},
  }
}
