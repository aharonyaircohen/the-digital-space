// Treat editor input as data, never an iframe URL or a server-side fetch target.
export function youtubeVideoId(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const trimmed = input.trim()
  if (!trimmed.startsWith('https://') || /[\s\\]/.test(trimmed)) return null
  let link: URL
  try { link = new URL(trimmed) } catch { return null }
  if (link.protocol !== 'https:' || link.username || link.password || link.port) return null

  let id: string | null = null
  if (link.hostname === 'youtu.be') {
    id = /^\/([\w-]+)\/?$/.exec(link.pathname)?.[1] ?? null
  } else if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(link.hostname)) {
    if (link.pathname === '/watch' && link.searchParams.getAll('v').length === 1) {
      id = link.searchParams.get('v')
    } else {
      id = /^\/(?:embed|shorts|live)\/([\w-]+)\/?$/.exec(link.pathname)?.[1] ?? null
    }
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null
}
