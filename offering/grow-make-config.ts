import {paymentSimulationEnabled} from '../simulation/config.ts'

/** All Grow/Make settings are server-only and off by default, including mobile enforcement. */
export type GrowMakeConfig = Readonly<{
  environment: 'sandbox' | 'production'
  paymentHost:string
  bUrl: string
  aUrl: string
  headerSecret: string
  notifyOrigin: string
  monthlyCreditCap: number
  monthlyUsage: number | null
  creationEnabled: boolean
  requireMobile: boolean
}>

type Environment = Readonly<Record<string, string | undefined>>
const makeHookHost = /^hook\.[a-z0-9-]+\.make\.com$/
const flag = (value: string | undefined, name: string) => {
  if (value === undefined || value === '') return false
  if (value !== 'true' && value !== 'false') throw new Error('Invalid ' + name)
  return value === 'true'
}
const originOf = (value: string | undefined, name: string) => {
  if (!value) throw new Error('Missing ' + name)
  let url: URL
  try {url = new URL(value)} catch {throw new Error('Invalid ' + name)}
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Invalid ' + name)
  }
  if (url.hostname === 'localhost' || url.hostname.endsWith('.localhost') || /^127\./.test(url.hostname)) throw new Error('Invalid ' + name)
  return url.origin
}
const hookUrl = (value: string | undefined, name: string) => {
  if (!value) throw new Error('Missing ' + name)
  let url: URL
  try {url = new URL(value)} catch {throw new Error('Invalid ' + name)}
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !makeHookHost.test(url.hostname)) {
    throw new Error('Invalid ' + name)
  }
  return url.href
}

export function growMakeFeatureEnabled(env: Environment = process.env) {
  return flag(env.GROW_MAKE_PAYMENTS_ENABLED, 'GROW_MAKE_PAYMENTS_ENABLED')
}

/** Returns undefined when the feature or simulator gate is off; throws on invalid values. */
export function readGrowMakeConfig(env: Environment = process.env): GrowMakeConfig | undefined {
  const enabled = growMakeFeatureEnabled(env)
  if (!enabled || paymentSimulationEnabled(env)) return undefined
  const environment = env.GROW_MAKE_ENVIRONMENT
  if (environment !== 'sandbox' && environment !== 'production') throw new Error('Invalid GROW_MAKE_ENVIRONMENT')
  const paymentHost=env.GROW_MAKE_PAYMENT_HOST??''
  if(!(environment==='sandbox'?['sandbox.meshulam.co.il','sandbox.grow.link']:['pay.grow.link','secure.meshulam.co.il','meshulam.co.il']).includes(paymentHost))throw Error('Invalid GROW_MAKE_PAYMENT_HOST')
  const headerSecret = env.GROW_MAKE_HEADER_SECRET
  if (!headerSecret || headerSecret.length < 32 || !/^[A-Za-z0-9_-]{32,256}$/.test(headerSecret)) {
    throw new Error('Invalid GROW_MAKE_HEADER_SECRET')
  }
  const notifyOrigin = originOf(env.GROW_MAKE_NOTIFY_ORIGIN, 'GROW_MAKE_NOTIFY_ORIGIN')
  if (env.SERVER_URL && originOf(env.SERVER_URL, 'SERVER_URL') !== notifyOrigin) throw new Error('GROW_MAKE_NOTIFY_ORIGIN mismatch')
  const capRaw = env.GROW_MAKE_MONTHLY_CREDIT_CAP ?? '800'
  if (!/^\d{1,3}$/.test(capRaw)) throw new Error('Invalid GROW_MAKE_MONTHLY_CREDIT_CAP')
  const monthlyCreditCap = Number(capRaw)
  if (monthlyCreditCap < 1 || monthlyCreditCap > 800) throw new Error('Invalid GROW_MAKE_MONTHLY_CREDIT_CAP')
  return {
    environment,paymentHost,
    bUrl: hookUrl(env.GROW_MAKE_B_URL, 'GROW_MAKE_B_URL'),
    aUrl: hookUrl(env.GROW_MAKE_A_URL, 'GROW_MAKE_A_URL'),
    headerSecret,
    notifyOrigin,
    monthlyCreditCap,
    monthlyUsage: /^\d{1,6}$/.test(env.GROW_MAKE_MONTHLY_USAGE ?? '') && env.GROW_MAKE_USAGE_MONTH === new Date().toISOString().slice(0,7) ? Number(env.GROW_MAKE_MONTHLY_USAGE) : null,
    creationEnabled: flag(env.GROW_MAKE_CREATION_ENABLED, 'GROW_MAKE_CREATION_ENABLED'),
    requireMobile: flag(env.GROW_MAKE_REQUIRE_MOBILE, 'GROW_MAKE_REQUIRE_MOBILE'),
  }
}

/** Callbacks for outstanding links must keep working after the creation flag is turned off. */
export function readGrowMakeApprovalTransport(env: Environment = process.env,environment?:string|null) {
  if (paymentSimulationEnabled(env)||!environment||env.GROW_MAKE_ENVIRONMENT!==environment) return undefined
  const headerSecret = env.GROW_MAKE_HEADER_SECRET
  if (!headerSecret || headerSecret.length < 32 || !/^[A-Za-z0-9_-]{32,256}$/.test(headerSecret)) return undefined
  const aUrl = env.GROW_MAKE_A_URL
  try {
    if (!aUrl || hookUrl(aUrl, 'GROW_MAKE_A_URL') !== aUrl) return undefined
  } catch {return undefined}
  return {aUrl, headerSecret}
}

export function growMakeMobileRequired(env:Environment=process.env){return growMakeFeatureEnabled(env)&&flag(env.GROW_MAKE_REQUIRE_MOBILE,'GROW_MAKE_REQUIRE_MOBILE')}
