/** Display-only punctuation projection; never use when persisting CMS content. */
export function normalizePublicString(value: string): string {
  return value.replace(/[\u2013\u2014]/gu, '-')
}
