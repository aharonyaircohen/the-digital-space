import {readScreeningConfig, screeningCookieName} from './screening-config.ts'
import {
  verifyScreeningToken,
  type ScreeningTokenEnv,
  type ScreeningTokenPayload,
} from './screening-token.ts'
import {verifyScreeningRecord, type ScreeningRecordFindByID} from './screening.ts'

export type ScreeningAccessDeps = {
  env?: ScreeningTokenEnv
  now?: number
  findByID?: ScreeningRecordFindByID
}

type CookieSource = {
  cookies?: {get?: (name: string) => {value?: string} | undefined}
  headers?: {get?: (name: string) => string | null}
}

function cookieToken(request: CookieSource): string | null {
  const fromCookies = request.cookies?.get?.(screeningCookieName)?.value
  if (typeof fromCookies === 'string' && fromCookies.length > 0) return fromCookies

  const header = request.headers?.get?.('cookie')
  if (typeof header !== 'string' || header.length === 0) return null
  for (const part of header.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0) continue
    if (part.slice(0, separator).trim() !== screeningCookieName) continue
    const value = part.slice(separator + 1).trim()
    return value.length > 0 ? value : null
  }
  return null
}

// Payload is imported only after the signed token has been verified, so bad or
// missing configuration never reaches the database layer.
async function payloadFindByID(): Promise<ScreeningRecordFindByID> {
  const [{getPayload}, configModule] = await Promise.all([
    import('payload'),
    import('@payload-config'),
  ])
  const payload = await getPayload({config: configModule.default})
  return (args) => payload.findByID(args)
}

// Verifies the current config version, the signed pass and the stored passed
// screening row. Missing or invalid config, secret or token returns null before
// any database access; missing, mismatched or errored rows fail closed too.
// The body, token, config and answers are never logged.
export async function verifyScreeningAccess(
  request: CookieSource,
  deps: ScreeningAccessDeps = {},
): Promise<ScreeningTokenPayload | null> {
  const env = deps.env ?? process.env
  const config = readScreeningConfig(env)
  if (!config) return null

  const token = cookieToken(request)
  if (!token) return null
  const payload = verifyScreeningToken(token, config.version, {env, now: deps.now})
  if (!payload) return null

  try {
    const findByID = deps.findByID ?? await payloadFindByID()
    if (!(await verifyScreeningRecord(payload, findByID))) return null
    return payload
  } catch {
    return null
  }
}
