// Pure helpers shared by the article list server component and the client
// search boundary. No CMS, React or server-only imports live here.
export const ARTICLE_SEARCH_PARAM = 'q'

export type SearchParams = Record<string, string | string[] | undefined>

// Next.js can deliver repeated keys as arrays. Reading the first value keeps
// routing, filtering and URL updates deterministic instead of stringifying an
// array into the query.
export function firstParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value.length ? value[0] : undefined
  return typeof value === 'string' ? value : undefined
}

export function cleanQuery(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function normalizeQuery(value: string): string {
  return cleanQuery(value).toLocaleLowerCase('he')
}

export function titleMatches(title: string, query: string): boolean {
  const needle = normalizeQuery(query)
  if (!needle) return true
  return normalizeQuery(title).includes(needle)
}

function parse(href: string): URL {
  return new URL(typeof href === 'string' && href ? href : '/articles', 'http://articles.local')
}

export function queryFromHref(href: string): string {
  return cleanQuery(parse(href).searchParams.get(ARTICLE_SEARCH_PARAM))
}

// Only the title query changes. The category, any unrecognized parameters and
// the hash remain in the address, including during back/forward.
export function hrefWithQuery(href: string, query: string): string {
  const url = parse(href)
  const value = cleanQuery(query)
  if (value) url.searchParams.set(ARTICLE_SEARCH_PARAM, value)
  else url.searchParams.delete(ARTICLE_SEARCH_PARAM)
  return url.pathname + url.search + url.hash
}

export function categoryHref(params: SearchParams, topic?: string, query?: string): string {
  const url = new URL('/articles', 'http://articles.local')
  if (topic) url.searchParams.set('topic', topic)
  const value = cleanQuery(query)
  if (value) url.searchParams.set(ARTICLE_SEARCH_PARAM, value)
  for (const [key, raw] of Object.entries(params || {})) {
    if (key === 'topic' || key === ARTICLE_SEARCH_PARAM) continue
    const first = firstParam(raw)
    if (first !== undefined) url.searchParams.set(key, first)
  }
  return url.pathname + url.search
}
