import {qaStagingServiceID,qaStagingOrigin} from '../auth/google-qa.ts'
type Environment = Readonly<Record<string, string | undefined>>
/** Simulator identity is independent of the legacy public-preview helper. */
export function paymentSimulationEnabled(env: Environment = process.env) {
  if (env.PAYMENT_SIMULATION_ENABLED !== 'true' || env.EMAIL_SENDING_ENABLED !== 'false') return false
  if (env.APP_ENV === 'staging') {
    if (env.RENDER !== 'true' || env.RENDER_SERVICE_ID !== qaStagingServiceID ||
      env.RENDER_EXTERNAL_HOSTNAME !== new URL(qaStagingOrigin).hostname) return false
    return ['SERVER_URL','NEXT_PUBLIC_SERVER_URL'].every(key => !env[key] || env[key] === qaStagingOrigin)
  }
  return env.APP_ENV === 'local' && !env.RENDER && !env.PAYLOAD_RENDER_STAGING && !env.RENDER_SERVICE_ID &&
    !env.RENDER_EXTERNAL_HOSTNAME && (env.NODE_ENV === 'test' || env.PAYLOAD_LOCAL_BENCHMARK === '1')
}
export function requirePaymentSimulation() {
  if (!paymentSimulationEnabled()) throw new Error('payment_simulation_disabled')
}
