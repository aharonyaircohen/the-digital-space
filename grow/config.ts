import {paymentSimulationEnabled} from '../simulation/config.ts'
const production = 'https://secure.meshulam.co.il/api/light/server/1.0'
const sandbox = 'https://sandbox.meshulam.co.il/api/light/server/1.0'
type Environment = Readonly<Record<string, string | undefined>>
export type GrowApprovalConfig = {base: string; pageCode: string; userId: string}

export function readGrowConfig(env: Environment = process.env) {
  if (paymentSimulationEnabled(env)) return {enabled:false, approval:undefined}
  const base = env.GROW_API_BASE || production
  if (base !== production && base !== sandbox) throw new Error('Invalid GROW_API_BASE')
  if (env.GROW_ENABLED && !['true', 'false'].includes(env.GROW_ENABLED)) throw new Error('Invalid GROW_ENABLED')
  const enabled = env.GROW_ENABLED === 'true'
  const pageCode = env.GROW_PAGE_CODE
  const userId = env.GROW_USER_ID
  if (Boolean(pageCode) !== Boolean(userId)) throw new Error('Set GROW_PAGE_CODE and GROW_USER_ID together')
  if ([pageCode, userId].some(value => value && !/^[a-z0-9_-]{1,160}$/i.test(value))) {
    throw new Error('Invalid Grow credentials')
  }
  const approval: GrowApprovalConfig | undefined = enabled && pageCode && userId ? {base, pageCode, userId} : undefined
  return {enabled, approval}
}
