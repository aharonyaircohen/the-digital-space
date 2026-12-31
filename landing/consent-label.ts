/** Optional short label; an absent/blank value preserves the approved legacy wording. */
export function consentCheckboxLabel(policy: {wording: unknown; checkboxLabel?: unknown}) {
  return typeof policy.checkboxLabel === 'string' && policy.checkboxLabel.trim() ? policy.checkboxLabel : String(policy.wording)
}
/** Persist both pieces as the complete consent evidence, including original line breaks. */
export function fullConsentWording(policy: {wording: string; checkboxLabel?: unknown}) {
  const label = consentCheckboxLabel(policy)
  return label === policy.wording ? policy.wording : policy.wording + '\n\n' + label
}
