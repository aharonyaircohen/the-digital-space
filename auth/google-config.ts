import { appEnvironment } from '../staging/environment.ts'
import { qaClientConfig } from './google-qa.ts'

export const googleRegistrationPath = '/courses/masa-banishima/consent'
export const googleCallbackPath = '/auth/google/callback'
export function googleConfig(env = process.env) {
  if (appEnvironment(env) === 'local') return null
  const { GOOGLE_CLIENT_ID: clientID, GOOGLE_CLIENT_SECRET: clientSecret, SERVER_URL } = env
  // A present real credential is never downgraded to the staging QA seam.
  if (clientID || clientSecret) {
    if (!clientID || !clientSecret || !SERVER_URL) return null
    try {
      const url = new URL(SERVER_URL)
      if (url.protocol !== 'https:' || url.href !== url.origin + '/') return null
      return { clientID, clientSecret, origin: url.origin }
    } catch {
      return null
    }
  }
  // Staging-only synthetic client so the real login UI can run without provider
  // credentials. qaClientConfig returns null unless every staging marker holds.
  return qaClientConfig(env)
}

export type GoogleConfig = NonNullable<ReturnType<typeof googleConfig>>

export function learnerReturn(input: unknown) {
  if (typeof input !== 'string' || /[\r\n]/.test(input)) return '/learn'
  if (input === googleRegistrationPath) return input
  const match = /^\/learn(?:\/([1-9]\d{0,9})(?:\/([1-9]\d{0,9})|\/survey(\?preview=(?:before|after))?)?)?$/.exec(input)
  return match && Number(match[1] ?? 0) <= 2147483647 && Number(match[2] ?? 0) <= 2147483647 ? input : '/learn'
}
