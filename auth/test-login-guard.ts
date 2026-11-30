import { APIError, type Payload, type PayloadRequest } from 'payload'
import { sql } from '@payloadcms/db-postgres'

/**
 * Context marker used to identify test-only login requests.
 * When present in req.context, the beforeLogin hook enforces test-user eligibility
 * inside the login transaction so any refusal rolls back the session.
 */
export const testLoginContext = 'testLoginOnly'

/**
 * Asserts that the given user is eligible for test login (role=learner, not disabled, testUser=true).
 * Runs inside the current transaction using FOR UPDATE to lock the row against concurrent changes.
 * Throws APIError with generic 401 message if ineligible or if no transaction is active.
 */
export async function assertTestLoginEligible(req: PayloadRequest, userId: number | string): Promise<void> {
  const transactionID = await req.transactionID
  if (!transactionID) {
    throw new APIError('האימייל או הסיסמה שגויים.', 401, null, true)
  }

  // Get the transaction-specific database handle
  const sessions = req.payload.db.sessions
  if (!sessions) {
    throw new APIError('האימייל או הסיסמה שגויים.', 401, null, true)
  }
  const txSession = sessions[transactionID]
  if (!txSession) {
    throw new APIError('האימייל או הסיסמה שגויים.', 401, null, true)
  }
  const txDb = txSession.db
  if (!txDb) {
    throw new APIError('האימייל או הסיסמה שגויים.', 401, null, true)
  }

  // Lock the row and check eligibility in one atomic operation
  // txDb is a Drizzle transaction which has an execute method
  // With node-postgres driver, execute returns { rows: [...] }, not an array directly
  type UserRow = { role: string; disabled: boolean; test_user: boolean }
  type QueryResult = { rows: UserRow[] } | UserRow[]
  const result = await (txDb as { execute: (q: unknown) => Promise<QueryResult> }).execute(sql`
    SELECT role, disabled, test_user
    FROM users
    WHERE id = ${userId}
    FOR UPDATE
  `)
  const rows = Array.isArray(result) ? result : result.rows
  const user = rows?.[0]
  if (!user || user.role !== 'learner' || user.disabled === true || user.test_user !== true) {
    throw new APIError('האימייל או הסיסמה שגויים.', 401, null, true)
  }
}

/**
 * Asserts that the user's committed row is still eligible for test login, reading it on a
 * separate pooled connection outside the login transaction.
 *
 * Why this is enough: a concurrent change that committed before our snapshot write is
 * visible to this committed read, so we refuse and the caller rolls back the session. A
 * change that tries to commit after our write blocks on our row lock until we commit, and
 * is then applied normally, so it stays committed and the next login is refused.
 */
export async function assertCommittedTestLoginEligible(payload: Payload, userId: number | string): Promise<void> {
  type UserRow = { role: string; disabled: boolean; test_user: boolean }
  const result = await payload.db.pool.query<UserRow>('SELECT role, disabled, test_user FROM users WHERE id = $1', [userId])
  const user = result.rows[0]
  if (!user || user.role !== 'learner' || user.disabled === true || user.test_user !== true) {
    throw new APIError('האימייל או הסיסמה שגויים.', 401, null, true)
  }
}