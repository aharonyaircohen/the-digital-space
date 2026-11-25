type MediaDocument = {
  course?: number | { id: number } | null
  filename?: string | null
  mimeType?: string | null
  url?: string | null
}

export function protectedPdfHref(media: MediaDocument | null, courseId: number, serverURL?: string | null) {
  if (!media || (typeof media.course === 'object' && media.course ? media.course.id : media.course) !== courseId) {
    return null
  }
  const { filename, url } = media
  if (!filename || !url || media.mimeType !== 'application/pdf' || /[\\/]/.test(filename)) return null
  const expected = '/api/media/file/' + encodeURIComponent(filename)
  const origin = serverURL?.replace(/\/$/, '')
  // Payload returns a root-relative route locally, but prefixes configured serverURL on Render.
  // Use only the authenticated same-origin API route; retain no arbitrary stored URL/query.
  if (url !== expected && (!origin || url !== origin + expected)) return null
  return expected
}
