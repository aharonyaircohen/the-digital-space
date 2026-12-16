// KOD-134c thin TypeScript adapter over the shared HTTP registration lifecycle.
//
// The gate and the thin runner use ops/qa/google-registration-http.cjs directly.
// This adapter exists only for TypeScript consumers (the offline unit tests):
// no database connection, course lookup, coupon, consent or capture work lives
// here anymore, and importing it has no side effects.
import {createRequire} from 'node:module'

const require = createRequire(import.meta.url)

export type RegistrationCounts = {
  users: number
  enrollments: number
  consents: number
  redemptions: number
  payments: number
  sends: number
}

export type HttpRegistration = {
  STAGING_ORIGIN: string
  SERVICE_ID: string
  checkOrigin(value: unknown): {ok: boolean; reason?: string; origin?: string}
  databaseHostsDistinct(env?: Readonly<Record<string, string | undefined>>): boolean
  prerequisites(env?: Readonly<Record<string, string | undefined>>): string[]
  requestAllowed(method: string, url: URL): boolean
  runRegistrationHttp(options: {
    env?: Readonly<Record<string, string | undefined>>
    origin: string
    runID: string
    transport: (request: {url: string; method: string; headers?: Record<string, string>; body?: string}) => Promise<{
      status: number
      body: string
      headers?: {get(name: string): string | null} | Record<string, string>
      setCookies?: string[]
    }>
  }): Promise<{ok: boolean; reason: string | null} & Record<string, unknown>>
}

export const httpRegistration = require('./google-registration-http.cjs') as HttpRegistration

// Operator proof only: both configured hosts must be present and different.
// The adapter never connects to either database and never prints a value.
export function verifiedDatabaseHosts(env: Readonly<Record<string, string | undefined>> = process.env) {
  return httpRegistration.databaseHostsDistinct(env)
}
