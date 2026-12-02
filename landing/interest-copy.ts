/**
 * S8 interest-form placeholders.
 *
 * Every learner-facing string on `/courses/<slug>/interest` lives here until
 * Aharon approves final copy. The only real marketing sentence on the form is
 * `marketingOptInWordingS8` in `landing/marketing-opt-in.ts`; the footer safety
 * line is also already approved and stays outside this module.
 */
export const interestCopy = {
  title: '[[כותרת דף התעניינות]]',
  lead: '[[טקסט פתיחה לדף התעניינות]]',
  nameLabel: '[[תווית שם]]',
  emailLabel: '[[תווית אימייל]]',
  phoneLabel: '[[תווית טלפון]]',
  optionalMarker: '[[סימון רשות]]',
  submit: '[[כפתור שליחה]]',
  success: '[[הודעת הצלחה]]',
  error: '[[הודעת שגיאה]]',
  rateLimited: '[[הודעת הגבלת קצב]]',
  honeypotLabel: '[[תווית שדה נסתר]]',
  skipLink: '[[קישור דילוג]]',
  brandName: '[[שם מותג]]',
} as const

export const INTEREST_PLACEHOLDER_VALUES = Object.values(interestCopy)
export const interestMissingMarker = /\[\[[^\]]*\]\]/

export function isInterestPlaceholder(value: string) {
  return interestMissingMarker.test(value)
}
