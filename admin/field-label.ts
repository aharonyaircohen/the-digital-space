/** Human-readable labels for feature-owned dynamic field builders; identifiers stay unchanged. */
export function adminFieldLabel(name: string): string {
  const labels: Record<string, string> = {submitLabel: 'Submit button label', intro: 'Introduction', thanks: 'Thank-you message', utmSource: 'UTM source', utmMedium: 'UTM medium', utmCampaign: 'UTM campaign', utmTerm: 'UTM term', utmContent: 'UTM content'}
  return labels[name] ?? name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().replace(/\b(id|url|seo|csv)\b/g, value => value.toUpperCase()).replace(/^./, value => value.toUpperCase())
}
