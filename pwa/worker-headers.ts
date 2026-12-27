export const workerCacheControl = 'no-cache, no-store, must-revalidate'
export type WorkerResponseContext = {pathname: string; authenticated: boolean}

/** Context comes from verified gate forwarding, never from client headers. */
export function isAuthenticatedWorkerResponse(context: WorkerResponseContext | undefined, status: number, contentType: string) {
  return context?.authenticated === true && context.pathname === '/sw.js'
    && status >= 200 && status < 300
    && /^(?:application|text)\/javascript(?:\s*;|$)/i.test(contentType)
}
