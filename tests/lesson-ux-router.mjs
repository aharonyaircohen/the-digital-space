import { useSyncExternalStore, createElement } from 'react'
const eventName = 'lesson-test-navigation'
const subscribe = callback => { window.addEventListener(eventName, callback); window.addEventListener('popstate', callback); return () => { window.removeEventListener(eventName, callback); window.removeEventListener('popstate', callback) } }
let search = '', params = new URLSearchParams()
function searchSnapshot() { if (location.search !== search) { search = location.search; params = new URLSearchParams(search) } return params }
const navigate = (href, replace = false) => { history[replace ? 'replaceState' : 'pushState']({}, '', href); window.dispatchEvent(new Event(eventName)) }
const router = { push: href => navigate(href), replace: href => navigate(href, true), refresh() {}, prefetch() {}, back: () => history.back(), forward: () => history.forward() }
export function useRouter() { return router }
export function useSearchParams() { return useSyncExternalStore(subscribe, searchSnapshot, searchSnapshot) }
export function usePathname() { return useSyncExternalStore(subscribe, () => location.pathname, () => location.pathname) }
export function useServerInsertedHTML() {}
export default function Link({ href, onClick, children, ...props }) {
  const { prefetch, ...anchorProps } = props
  void prefetch
  return createElement('a', { ...anchorProps, href, onClick: event => { onClick?.(event); if (!event.defaultPrevented && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) { event.preventDefault(); navigate(href) } } }, children)
}
