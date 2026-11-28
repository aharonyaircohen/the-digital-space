import { getPayload } from 'payload'
import config from '../payload.config'
import { googleAdminPilot } from './google-admin-config'
import { buildGoogleAdminHandlers } from './google-admin-handlers'
import { adminStore } from './google-admin-store'
import { verifyGoogleCredential } from './google-verify'

export const googleAdminHandlers=buildGoogleAdminHandlers({
  config:googleAdminPilot,
  verify:verifyGoogleCredential,
  async store(settings) { return adminStore(await getPayload({config}),settings) },
  audit(outcome) { console.info(JSON.stringify({event:'google_owner_admin_auth',outcome})) },
})
