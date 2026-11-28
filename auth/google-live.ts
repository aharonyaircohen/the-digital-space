import { requestId } from '../ops/log'
import { getPayload } from 'payload'
import config from '../payload.config'
import { googleCallbackPath, googleConfig } from './google-config'
import { buildGoogleHandlers } from './google-handlers'
import { store } from './google-store'
import { verifyGoogleCredential } from './google-verify'

export const googleHandlers = buildGoogleHandlers({
  config: googleConfig,
  verify: verifyGoogleCredential,
  async exchange(code, verifier, cfg) {
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(5000),
      body: new URLSearchParams({
        code, code_verifier: verifier, client_id: cfg.clientID, client_secret: cfg.clientSecret,
        redirect_uri: cfg.origin + googleCallbackPath, grant_type: 'authorization_code',
      }),
    })
    if (!response.ok) throw new Error('Google code exchange failed')
    const result = await response.json()
    if (typeof result.id_token !== 'string' || result.id_token.length > 24 * 1024) throw new Error('Google ID token missing')
    return result.id_token
  },
  async store() { return store(await getPayload({config})) },
  audit(outcome, request) {
    console.info(JSON.stringify({time: new Date().toISOString(), event: 'google_learner_auth', outcome,
      requestId: requestId(request.headers)}))
  },
})
