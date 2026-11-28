import { appEnvironment } from '../staging/environment.ts'

export const googleCallbackPath = '/auth/google/callback'
export function googleConfig(env = process.env) {
  if (appEnvironment(env) === 'local') return null
  const { GOOGLE_CLIENT_ID: clientID, GOOGLE_CLIENT_SECRET: clientSecret, SERVER_URL } = env
  if (!clientID || !clientSecret || !SERVER_URL) return null
  try {
    const url = new URL(SERVER_URL)
    if (url.protocol !== 'https:' || url.href !== url.origin + '/') return null
    return { clientID, clientSecret, origin: url.origin }
  } catch {
    return null
  }
}

export type GoogleConfig = NonNullable<ReturnType<typeof googleConfig>>

export function learnerReturn(input: unknown) {
  return typeof input === 'string' && /^\/learn(?:\/[1-9]\d{0,9}(?:\/[1-9]\d{0,9})?)?$/.test(input) &&
    !/[\r\n]/.test(input) && input.split('/').slice(2).every(id => Number(id) <= 2147483647) ? input : '/learn'
}
