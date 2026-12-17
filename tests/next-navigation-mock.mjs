import { createElement, useSyncExternalStore } from 'react'

// Tests change the globals, then dispatch this event on window to re-render subscribers.
export const TEST_ROUTE_EVENT = '__u2_route_change'

function subscribe(callback) {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener(TEST_ROUTE_EVENT, callback)
  return () => window.removeEventListener(TEST_ROUTE_EVENT, callback)
}

function pathnameSnapshot() {
  return globalThis.__U2_PATHNAME || '/learn'
}

export function usePathname() {
  return useSyncExternalStore(subscribe, pathnameSnapshot, pathnameSnapshot)
}
export function useRouter() {
  return { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} }
}

let cachedSearch = null
let cachedParams = new URLSearchParams()
function searchParamsSnapshot() {
  const value = globalThis.__U2_SEARCH_PARAMS
  const search = typeof value === 'string' ? value.replace(/^\?/, '') : ''
  if (search !== cachedSearch) {
    cachedSearch = search
    cachedParams = new URLSearchParams(search)
  }
  return cachedParams
}

export function useSearchParams() {
  return useSyncExternalStore(subscribe, searchParamsSnapshot, searchParamsSnapshot)
}
export function useServerInsertedHTML() {}
export function useParams() {
  return {}
}
export default function NextLink({ href, children, ...props }) {
  return createElement('a', { href, ...props }, children)
}
export function notFound() {
  throw new Error('NEXT_NOT_FOUND')
}
