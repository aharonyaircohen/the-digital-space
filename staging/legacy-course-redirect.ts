/** Keep bookmarks to the former public preview course on the live journey. */
export function legacyCourseRedirect(url: URL) {
  if (url.pathname !== '/courses/dmama-haya') return null
  const destination = new URL('/courses/masa-banishima', url)
  destination.search = url.search
  return Response.redirect(destination, 308)
}
