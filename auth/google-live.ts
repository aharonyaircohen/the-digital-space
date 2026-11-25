import { getPayload } from 'payload'
import config from '../payload.config'
import { googlePilot } from './google-config'
import { buildGoogleHandlers } from './google-handlers'
import { store } from './google-store'
import { verifyGoogleCredential } from './google-verify'

export const googleHandlers = buildGoogleHandlers({
  config: googlePilot,
  verify: verifyGoogleCredential,
  async store(settings) {
    return store(await getPayload({config}), settings.generation)
  },
  audit(outcome) {
    console.info(JSON.stringify({event: 'google_learner_auth', outcome}))
  },
})
