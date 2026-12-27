// A refresh records the server navigation without remounting client components.
export function useRouter() {
  return {
    refresh() { globalThis.__ROUTER_CALLS.push(['refresh']) },
    push(href) { globalThis.__ROUTER_CALLS.push(['push', href]) },
  }
}
