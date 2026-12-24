import { APIError, type Endpoint, type Payload } from 'payload'
import { appEnvironment } from '../staging/environment.ts'
import { testLoginContext } from './test-login-guard.ts'

export function passwordLoginAllowed(user: {role?: string | null; disabled?: boolean | null; testUser?: boolean | null}) {
  return !user.disabled && (user.role === 'admin' || (user.role === 'learner' && user.testUser === true) || appEnvironment() !== 'production')
}

/**
 * Determines if a native password login (via Payload's /api/users/login or payload.login)
 * is allowed for a user with the given role and request context.
 *
 * In production:
 * - Admin: always allowed (no context needed)
 * - Learner: only allowed when req.context[testLoginContext] === true (i.e. via handleTestLogin)
 * In non-production:
 * - Admin and learner: always allowed (context doesn't matter)
 *
 * @param role - User's role ('admin' or 'learner')
 * @param context - Request context object (may be undefined)
 * @param isProduction - Whether the app is running in production
 * @returns true if native password login is allowed
 */
export function nativePasswordLoginAllowed(
  role: string | null | undefined,
  context: Record<string, unknown> | undefined,
  isProduction: boolean,
): boolean {
  if (role === 'admin') return true
  if (!isProduction) return true
  // In production, non-admin (learner) requires testLoginOnly context
  return context?.[testLoginContext] === true
}

export function applyPasswordSessionPolicy(payload: Payload) {
  const strategies = payload.authStrategies
  const native = strategies.find(strategy => strategy.name === 'local-jwt')
  if (!native) throw new Error('Payload native authentication strategy is missing')
  payload.authStrategies = [{
    ...native,
    async authenticate(args) {
      const result = await native.authenticate(args)
      return !result.user || passwordLoginAllowed(result.user) ? result : {user: null}
    },
  }, ...strategies.filter(strategy => strategy !== native)]
}

const binding: Endpoint['handler'] = async req => {
  if (req.user?.role !== 'admin') throw new APIError('You do not have permission to perform this action.', 403, null, true)
  const id = Number(req.routeParams?.id)
  if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) throw new APIError('Learner not found.', 404, null, true)
  const pool = req.payload.db.pool
  const headers = {'Cache-Control': 'no-store'}
  if (req.method === 'POST') {
    const origin = req.payload.config.serverURL || new URL(req.url!).origin
    if (req.headers.get('origin') !== origin) throw new APIError('You do not have permission to perform this action.', 403, null, true)
    const connection = await pool.connect()
    try {
      await connection.query('BEGIN')
      const result = await connection.query(`UPDATE users SET google_subject=NULL, google_bound_at=NULL, updated_at=now()
        WHERE id=$1 AND role='learner' RETURNING id`, [id])
      if (!result.rowCount) throw new APIError('Learner not found.', 404, null, true)
      await connection.query('DELETE FROM google_learner_sessions WHERE user_id=$1', [id])
      await connection.query('COMMIT')
    } catch (error) {
      await connection.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      connection.release()
    }
    req.payload.logger.info({event: 'google_learner_unbound', userId: id, adminId: req.user.id})
    return Response.json({bound: false, boundAt: null}, {headers})
  }
  const {rows} = await pool.query(`SELECT google_subject IS NOT NULL AS bound, google_bound_at AS "boundAt"
    FROM users WHERE id=$1 AND role='learner'`, [id])
  if (!rows[0]) throw new APIError('Learner not found.', 404, null, true)
  return Response.json(rows[0], {headers})
}

export const googleBindingEndpoints: Endpoint[] = [
  {path: '/:id/google-binding', method: 'get', handler: binding},
  {path: '/:id/google-binding', method: 'post', handler: binding},
]

export const blockedRecoveryMessage = 'שחזור סיסמה אינו זמין לחשבון זה.'

export const restrictProductionRecovery: NonNullable<NonNullable<import('payload').CollectionConfig['hooks']>['beforeOperation']>[number] =
  async ({args, operation, req}) => {
    if (appEnvironment() !== 'production' || (operation !== 'forgotPassword' && operation !== 'resetPassword')) return args
    const deny = () => new APIError(blockedRecoveryMessage, 404, null, true)
    if (req.user && req.user.role !== 'admin') throw deny()
    const data = args.data as {email?: string; token?: string}
    const value = operation === 'forgotPassword'
      ? typeof data.email === 'string' && data.email.trim().toLowerCase()
      : typeof data.token === 'string' && data.token
    if (!value || value.length > 254) throw deny()
    const account = await req.payload.db.findOne({collection: 'users', req, where: {and: [
      {role: {equals: 'admin'}}, {disabled: {equals: false}},
      operation === 'forgotPassword' ? {email: {equals: value}} : {resetPasswordToken: {equals: value}},
    ]}})
    if (!account) throw deny()
    return args
  }
