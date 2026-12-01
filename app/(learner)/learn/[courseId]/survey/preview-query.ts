/**
 * Validates that the raw query string is exactly "preview=before" or "preview=after"
 * with no extra keys, no duplicates, and no other junk.
 * This is used to gate preview mode in the survey page.
 */
export function isExactPreviewQuery(searchParams: Record<string, string | string[] | undefined>): boolean {
  const previewParam = searchParams.preview
  return (
    Object.keys(searchParams).length === 1 &&
    'preview' in searchParams &&
    !Array.isArray(previewParam) &&
    (previewParam === 'before' || previewParam === 'after')
  )
}