import { createElement } from 'react'

export function usePathname() {
  return globalThis.__U2_PATHNAME || '/learn'
}
export function useRouter() {
  return { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} }
}
export function useSearchParams() {
  return new URLSearchParams()
}
export function useServerInsertedHTML() {}
export function useParams() {
  return {}
}
export default function NextLink({ href, children, ...props }) {
  return createElement('a', { href, ...props }, children)
}
