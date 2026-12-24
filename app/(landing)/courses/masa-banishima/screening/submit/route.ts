import {POST as genericScreeningPost} from '../../../[slug]/screening/submit/route'
import {legacyOffering} from '../../../../../../landing/lifecycle'
import {legacyCheckoutIsActive} from '../../../../../../landing/lifecycle'
import {NextResponse} from 'next/server'
import {readWebhookBody} from '../../../../../../integrations/webhook-body'
import {parseScreeningAnswers, recordScreeningOutcome} from '../../../../../../landing/screening'
import {
  isScreeningEnabled,
  readScreeningConfig,
  screeningCookieName,
  screeningPath,
  screeningStopPath,
} from '../../../../../../landing/screening-config'
import {
  screeningCookieOptions,
  signScreeningToken,
  type ScreeningTokenEnv,
} from '../../../../../../landing/screening-token'
import {consentPath, isRegistrationOpen, landingPath} from '../../../../../../landing/site'

const noStore = {'Cache-Control': 'no-store'}

function redirectTo(path: string) {
  return new NextResponse(null, {status: 303, headers: {Location: path, ...noStore}})
}

// Any failed or stopped attempt drops the old pass so it cannot be reused.
function clearScreeningPass(response: NextResponse, env: ScreeningTokenEnv) {
  response.cookies.set(screeningCookieName, '', {...screeningCookieOptions(env), maxAge: 0})
}

function failedRedirect(path: string, env: ScreeningTokenEnv) {
  const response = redirectTo(path)
  clearScreeningPass(response, env)
  return response
}

function answersError(env: ScreeningTokenEnv) {
  return failedRedirect(`${screeningPath}?error=answers`, env)
}

function unavailableError(env: ScreeningTokenEnv) {
  return failedRedirect(`${screeningPath}?error=unavailable`, env)
}

async function boundedFormData(request: Request, body: Buffer): Promise<FormData | null> {
  const contentType = request.headers.get('content-type') ?? ''
  if (/^application\/x-www-form-urlencoded(?:;|$)/i.test(contentType)) {
    const data = new FormData()
    for (const [name, value] of new URLSearchParams(body.toString('utf8'))) data.append(name, value)
    return data
  }
  if (/^multipart\/form-data(?:;|$)/i.test(contentType)) {
    return new Response(new Uint8Array(body), {headers: {'content-type': contentType}}).formData()
  }
  return null
}

export async function POST(request: Request) {
  if(await legacyOffering()) return genericScreeningPost(request,{params:Promise.resolve({slug:'masa-banishima'})})
  const env = process.env

  // Registration being closed keeps priority and must not read the body.
  if (!isRegistrationOpen(env) || !await legacyCheckoutIsActive()) {
    return redirectTo(consentPath)
  }

  if (!isScreeningEnabled(env)) {
    return failedRedirect(landingPath, env)
  }

  const screeningConfig = readScreeningConfig(env)
  if (!screeningConfig || !env.PAYLOAD_SECRET) {
    return failedRedirect(screeningPath, env)
  }

  let body: Buffer
  try {
    const bounded = await readWebhookBody(request)
    if (bounded.oversized) return answersError(env)
    body = bounded.body
  } catch {
    return answersError(env)
  }

  let formData: FormData
  try {
    const parsed = await boundedFormData(request, body)
    if (!parsed) return answersError(env)
    formData = parsed
  } catch {
    return answersError(env)
  }

  const answers = parseScreeningAnswers(formData, screeningConfig)
  if (!answers.ok) return answersError(env)

  try {
    const [{getPayload}, {default: config}] = await Promise.all([
      import('payload'),
      import('@payload-config'),
    ])
    const payload = await getPayload({config})
    const recordId = await recordScreeningOutcome(
      answers.anyYes,
      screeningConfig,
      (args) => payload.create(args),
    )

    if (answers.anyYes) {
      return failedRedirect(screeningStopPath, env)
    }

    if (typeof recordId !== 'number' || !Number.isSafeInteger(recordId) || recordId <= 0) {
      return unavailableError(env)
    }

    const token = signScreeningToken({recordId, version: screeningConfig.version}, {env})
    if (!token) return unavailableError(env)

    const response = redirectTo(consentPath)
    response.cookies.set(screeningCookieName, token, screeningCookieOptions(env))
    return response
  } catch {
    return unavailableError(env)
  }
}
