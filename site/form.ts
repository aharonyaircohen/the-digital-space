export function siteRequestOrigin(request: Request, configuredOrigin?: string) {
  if (configuredOrigin) return new URL(configuredOrigin).origin
  const url = new URL(request.url)
  // Next's loopback dev server reconstructs Request.url with localhost even
  // when the browser used 127.0.0.1. Hosted environments use SERVER_URL.
  const host = request.headers.get('host')
  if (host && ['localhost', '127.0.0.1'].includes(url.hostname)) {
    try {
      const incoming = new URL(url.protocol + '//' + host)
      if (['localhost', '127.0.0.1'].includes(incoming.hostname) && incoming.port === url.port) return incoming.origin
    } catch { /* Invalid hosts keep the original origin and fail comparison. */ }
  }
  return url.origin
}

// Bound chunked bodies too, before multipart parsing. No personal data is logged.
export async function boundedSiteForm(request: Request, expectedOrigin = new URL(request.url).origin): Promise<FormData | null> {
  const maxBytes = 8192
  if (request.headers.get('origin') !== expectedOrigin) return null
  if (Number(request.headers.get('content-length') || 0) > maxBytes) return null
  const reader = request.body?.getReader()
  if (!reader) return null
  const parts: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const {done, value} = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maxBytes) { await reader.cancel(); return null }
      parts.push(value)
    }
    const body = Buffer.concat(parts)
    return await new Response(body, {headers: {'content-type': request.headers.get('content-type') || ''}}).formData()
  } catch { return null } finally { reader.releaseLock() }
}
