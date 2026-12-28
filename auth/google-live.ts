import { requestId } from '../ops/log'
import { getPayload } from 'payload'
import config from '../payload.config'
import { googleCallbackPath, googleConfig } from './google-config'
import { buildGoogleHandlers } from './google-handlers'
import { store } from './google-store'
import { verifyGoogleCredential } from './google-verify'
import {
  qaExchange,
  qaGoogleSeam,
  qaSignInGuard,
  qaVerify,
} from './google-qa'

export const googleHandlers = buildGoogleHandlers({
  config: googleConfig,
  verify: async (credential, aud) => qaVerify(credential, aud, () => verifyGoogleCredential(credential, aud)),
  async exchange(code, verifier, cfg) {
    return qaExchange(code, verifier, cfg, async () => {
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
    })
  },
  async store() {
    const payload = await getPayload({config})
    const sessions = store(payload)
    if (!qaGoogleSeam()) return sessions
    return {
      ...sessions,
      // The production resolver is untouched; the seam only refuses unsafe
      // linking before it runs.
      async signIn(identity, previousHash, intent) {
        const refusal = await qaSignInGuard(identity, async email => {
          const {rows} = await payload.db.pool.query(
            'SELECT id, role, disabled, google_subject FROM users WHERE lower(btrim(email))=$1 ORDER BY id LIMIT 2', [email])
          return rows
        })
        if (refusal) return refusal
        return sessions.signIn(identity, previousHash, intent)
      },
    }
  },
  audit(outcome, request) {
    console.info(JSON.stringify({time: new Date().toISOString(), event: 'google_learner_auth', outcome,
      requestId: requestId(request.headers)}))
  },
})
