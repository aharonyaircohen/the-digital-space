import { questionRequired, scaleRange, type Answer, type Question, type Stage } from '../../../surveys/domain.ts'

export type SurveyValue = number | string | null
export type SurveyErrorCode = 'scale' | 'choice' | 'text'
export type SurveyFieldError = {code: SurveyErrorCode; message: string}
export type SurveyIssue = SurveyFieldError & {index: number; label: string}

export const surveyErrors: Record<SurveyErrorCode, string> = {
  scale: 'נא לבחור דירוג',
  choice: 'נא לבחור אפשרות',
  text: 'נא למלא את השדה',
}
export const surveySummaryHeading = 'לא ניתן לשלוח עדיין. יש להשלים את השאלות החובה:'

export function emptySurveyValues(questions: Question[]): SurveyValue[] {
  return questions.map(question => question.kind === 'scale' ? null : '')
}

export function surveyValueError(question: Question, value: SurveyValue | undefined): SurveyFieldError | null {
  if (!questionRequired(question)) return null
  if (question.kind === 'scale') {
    return typeof value === 'number' && scaleRange(question).scores.includes(value) ? null : {
      code: 'scale', message: surveyErrors.scale,
    }
  }
  if (question.kind === 'choice') {
    return typeof value === 'string' && question.options.includes(value) ? null : {
      code: 'choice', message: surveyErrors.choice,
    }
  }
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 2000 ? null : {
    code: 'text', message: surveyErrors.text,
  }
}

// A zero is a real scale answer, while an empty optional answer has no value at all.
export function answeredSurveyValue(question: Question, value: SurveyValue | undefined): boolean {
  if (question.kind === 'scale') return typeof value === 'number' && scaleRange(question).scores.includes(value)
  if (question.kind === 'choice') return typeof value === 'string' && question.options.includes(value)
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 2000
}

export function missingSurveyAnswers(questions: Question[], values: SurveyValue[]): SurveyIssue[] {
  return questions.flatMap((question, index) => {
    const issue = surveyValueError(question, values[index])
    return issue ? [{...issue, index, label: question.label}] : []
  })
}

export function surveyProgress(questions: Question[], values: SurveyValue[]) {
  const total = questions.length
  const answered = questions.reduce((count, question, index) => count + (answeredSurveyValue(question, values[index]) ? 1 : 0), 0)
  return {
    answered, total, show: total >= 5,
    percent: total === 0 ? 0 : Math.round(answered * 100 / total),
    label: `נענו ${answered} מתוך ${total}`,
  }
}

// Keep the wire format aligned with questions even when a submitted form has gaps.
export function readSurveyAnswers(questions: Question[], values: SurveyValue[]): Answer[] {
  return questions.map((question, index) => {
    const value = values[index]
    if (question.kind === 'scale') return typeof value === 'number' && answeredSurveyValue(question, value) ? value : null
    if (question.kind === 'choice') return typeof value === 'string' && question.options.includes(value) ? value : null
    // Blank text goes over the wire as ''; readAnswers normalizes it to null.
    return typeof value === 'string' && value.length <= 2000 ? value.trim() : ''
  })
}

export function surveyPayload(input: {
  courseId: number; stage: Stage; version: string; questions: Question[]; values: SurveyValue[]; skip: boolean
}) {
  return {
    courseId: input.courseId, stage: input.stage, version: input.version,
    answers: readSurveyAnswers(input.questions, input.values), skip: input.skip,
  }
}
