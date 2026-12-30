import {appEnvironment, isTdspaceStaging} from '../staging/environment.ts'
type Environment = Readonly<Record<string, string | undefined>>
/** Explicit APP_ENV is mandatory: the application's legacy defaults are unsafe here. */
export function paymentSimulationEnabled(env: Environment = process.env) {
  if (env.PAYMENT_SIMULATION_ENABLED !== 'true' || env.EMAIL_SENDING_ENABLED !== 'false') return false
  if (env.APP_ENV !== 'staging' && env.APP_ENV !== 'local') return false
  if (appEnvironment(env) === 'staging') return isTdspaceStaging(env)
  return !env.RENDER && !env.PAYLOAD_RENDER_STAGING && !env.RENDER_SERVICE_ID &&
    (env.NODE_ENV === 'test' || env.PAYLOAD_LOCAL_BENCHMARK === '1')
}
export function requirePaymentSimulation() {
  if (!paymentSimulationEnabled()) throw new Error('payment_simulation_disabled')
}
