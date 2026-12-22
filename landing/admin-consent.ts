import {CONSENT_MISSING, CONSENT_UNEVALUATED, CONSENT_YES} from './payment-consent.ts'

/** Historic labels are produced by shared evidence code; keep its public contract intact. */
export function adminConsentLabel(value: string): string {
  if (value === CONSENT_MISSING) return 'Missing'
  if (value === CONSENT_UNEVALUATED) return 'Unable to check'
  if (value === CONSENT_YES) return 'Yes'
  if (value.startsWith(CONSENT_YES + ', ')) return 'Yes' + value.slice(CONSENT_YES.length)
  return value
}
export function adminConsentWarning(value: string): boolean {
  return value === CONSENT_MISSING || value === CONSENT_UNEVALUATED
}
