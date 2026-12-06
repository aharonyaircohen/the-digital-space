import assert from 'node:assert/strict'
import { getPayload } from 'payload'
import config from '../payload.config'
import { handleTestLogin } from '../auth/test-login'
import { testLoginContext } from '../auth/test-login-guard'
import { createLocalReq } from 'payload'
import type { PoolClient, QueryResult } from 'pg'

process.env.APP_ENV = 'production'

const payload = await getPayload({ config })

async function countSessions(userId: number): Promise<number> {
  const { rows } = await payload.db.pool.query('SELECT count(*)::int AS n FROM users_sessions WHERE _parent_id = $1', [userId])
  return Number(rows[0].n)
}

function makeRequest(body: unknown, origin: string): Request {
  return new Request('http://test.example.invalid/auth/test-login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Origin': origin,
    },
    body: JSON.stringify(body),
  })
}

async function getUserRole(userId: number): Promise<string | null> {
  const { rows } = await payload.db.pool.query('SELECT role FROM users WHERE id = $1', [userId])
  return rows[0]?.role ?? null
}

async function getUserTestUser(userId: number): Promise<boolean | null> {
  const { rows } = await payload.db.pool.query('SELECT test_user FROM users WHERE id = $1', [userId])
  return rows[0]?.test_user ?? null
}

async function getUserDisabled(userId: number): Promise<boolean | null> {
  const { rows } = await payload.db.pool.query('SELECT disabled FROM users WHERE id = $1', [userId])
  return rows[0]?.disabled ?? null
}

/**
 * Failure-bounding watchdog only (never used to synchronize a race): rejects if the
 * wrapped promise has not settled within `ms` and always clears its timer in finally.
 */
function withDeadline<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms)
  })
  const raced = Promise.race([promise, deadline]) as Promise<T>
  return raced.finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

type BlockedWriterRow = {
  wait_event_type: string | null
  blockers: number[] | null
  transactionid_wait: boolean
}

/**
 * Proves from a pool connection that a writer backend is waiting on the login
 * transaction's lock. Bounded by attempt count; every iteration is a real SQL await,
 * with no sleeps or timer-based synchronization.
 */
async function observeBlockedTestLoginWriter(writerPid: number): Promise<boolean> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const { rows } = await payload.db.pool.query<BlockedWriterRow>(
      `SELECT
         a.wait_event_type,
         pg_blocking_pids($1) AS blockers,
         EXISTS (
           SELECT 1 FROM pg_locks AS l
           WHERE l.pid = $1 AND l.locktype = 'transactionid' AND l.granted = false
         ) AS transactionid_wait
       FROM pg_stat_activity AS a
       WHERE a.pid = $1`,
      [writerPid]
    )
    const row = rows[0]
    // An ungranted transactionid lock is the definitive row-lock wait signal;
    // pg_blocking_pids + a Lock wait event confirms the holder is the login tx.
    if (
      row?.transactionid_wait === true ||
      (row.wait_event_type === 'Lock' && Array.isArray(row.blockers) && row.blockers.length > 0)
    ) {
      return true
    }
  }
  return false
}

type FindOneArgs = { collection: string; [key: string]: unknown }
type LoginDb = { findOne: (args: FindOneArgs) => Promise<{ id?: unknown } | null> }

/**
 * Wraps payload.db.findOne so that the first users read returning this user runs
 * `afterRead` before handing the (now possibly stale) result back to Payload.
 */
function interceptLoginUserRead(userId: number, afterRead: () => Promise<void>) {
  const db = payload.db as unknown as LoginDb
  const original = db.findOne
  // Call the real method with its adapter as `this`; restoring the unbound original keeps
  // payload.db untouched after the race.
  const boundOriginal = original.bind(db)
  let fired = false
  db.findOne = async (args) => {
    const result = await boundOriginal(args)
    if (!fired && args.collection === 'users' && result && String(result.id) === String(userId)) {
      fired = true
      await afterRead()
    }
    return result
  }
  return {
    fired: () => fired,
    restore: () => {
      db.findOne = original
    },
  }
}

try {
  const credentials = { email: 'admin@proof.invalid', password: process.env.PROOF_ADMIN_PASSWORD! }
  const admin = await payload.login({ collection: 'users', data: credentials })
  assert.ok(admin.user)
  assert.equal(admin.user.role, 'admin')

  // Create test learner with testUser=true
  const testLearner = await payload.create({
    collection: 'users',
    overrideAccess: false,
    user: admin.user,
    data: { name: 'Test Learner', email: 'test-learner@example.invalid', role: 'learner', disabled: false, testUser: true },
  })
  const testPassword = 'test-learner-password-123'
  await payload.update({ collection: 'users', id: testLearner.id, data: { password: testPassword }, overrideAccess: true })

  // Create non-test learner
  const regularLearner = await payload.create({
    collection: 'users',
    overrideAccess: false,
    user: admin.user,
    data: { name: 'Regular Learner', email: 'regular-learner@example.invalid', role: 'learner', disabled: false, testUser: false },
  })
  const regularPassword = 'regular-learner-password-123'
  await payload.update({ collection: 'users', id: regularLearner.id, data: { password: regularPassword }, overrideAccess: true })

  // Create disabled test learner
  const disabledTestLearner = await payload.create({
    collection: 'users',
    overrideAccess: false,
    user: admin.user,
    data: { name: 'Disabled Test Learner', email: 'disabled-test@example.invalid', role: 'learner', disabled: true, testUser: true },
  })
  const disabledPassword = 'disabled-test-password-123'
  await payload.update({ collection: 'users', id: disabledTestLearner.id, data: { password: disabledPassword }, overrideAccess: true })

  const serverOrigin = payload.config.serverURL || 'https://test.example.invalid'

  // 1. Admin credentials -> 401, no Set-Cookie, session count unchanged
  const adminSessionsBefore = await countSessions(admin.user.id)
  const adminResp = await handleTestLogin(payload, makeRequest({ email: credentials.email, password: credentials.password }, serverOrigin))
  assert.equal(adminResp.status, 401)
  assert.equal(adminResp.headers.get('Set-Cookie'), null)
  const adminSessionsAfter = await countSessions(admin.user.id)
  assert.equal(adminSessionsAfter, adminSessionsBefore)

  // 2. Non-test learner with correct password -> 401, no Set-Cookie, session count unchanged
  const regularSessionsBefore = await countSessions(regularLearner.id)
  const regularResp = await handleTestLogin(payload, makeRequest({ email: 'regular-learner@example.invalid', password: regularPassword }, serverOrigin))
  assert.equal(regularResp.status, 401)
  assert.equal(regularResp.headers.get('Set-Cookie'), null)
  const regularSessionsAfter = await countSessions(regularLearner.id)
  assert.equal(regularSessionsAfter, regularSessionsBefore)

  // 3. Disabled test learner -> 401, no session
  const disabledSessionsBefore = await countSessions(disabledTestLearner.id)
  const disabledResp = await handleTestLogin(payload, makeRequest({ email: 'disabled-test@example.invalid', password: disabledPassword }, serverOrigin))
  assert.equal(disabledResp.status, 401)
  assert.equal(disabledResp.headers.get('Set-Cookie'), null)
  const disabledSessionsAfter = await countSessions(disabledTestLearner.id)
  assert.equal(disabledSessionsAfter, disabledSessionsBefore)

  // 4. Test learner with wrong password -> 401, quickly (deadlock regression).
  // A real 5000ms watchdog rejects if handleTestLogin hangs instead of leaving the
  // suite stuck forever. This is a timeout, not sleep-based synchronization.
  const wrongPasswordStarted = Date.now()
  let wrongPasswordTimer: ReturnType<typeof setTimeout> | undefined
  const wrongPasswordDeadline = new Promise<never>((_, reject) => {
    wrongPasswordTimer = setTimeout(() => reject(new Error('wrong password login hung past 5000ms')), 5000)
  })
  let wrongPasswordResp: Response
  try {
    wrongPasswordResp = await Promise.race([
      handleTestLogin(payload, makeRequest({ email: 'test-learner@example.invalid', password: 'wrong-password' }, serverOrigin)),
      wrongPasswordDeadline,
    ])
  } finally {
    if (wrongPasswordTimer !== undefined) clearTimeout(wrongPasswordTimer)
  }
  const wrongPasswordElapsed = Date.now() - wrongPasswordStarted
  assert.equal(wrongPasswordResp.status, 401)
  assert.equal(wrongPasswordResp.headers.get('Set-Cookie'), null)
  assert.ok(wrongPasswordElapsed < 5000, `wrong password took ${wrongPasswordElapsed}ms (expected under 5000ms)`)

  // 5. Foreign origin -> 403
  const foreignOriginResp = await handleTestLogin(payload, makeRequest({ email: 'test-learner@example.invalid', password: testPassword }, 'https://evil.example.invalid'))
  assert.equal(foreignOriginResp.status, 403)

  // 6. Test learner with correct password -> 200, Set-Cookie contains token cookie, session count increased
  const testSessionsBefore = await countSessions(testLearner.id)
  const successResp = await handleTestLogin(payload, makeRequest({ email: 'test-learner@example.invalid', password: testPassword }, serverOrigin))
  assert.equal(successResp.status, 200)
  const setCookie = successResp.headers.get('Set-Cookie')
  assert.ok(setCookie, 'Set-Cookie header is missing')
  const cookiePrefix = payload.config.cookiePrefix
  const expectedCookieName = `${cookiePrefix}-token`
  assert.ok(setCookie.startsWith(`${expectedCookieName}=`), `Set-Cookie does not start with ${expectedCookieName}=, got: ${setCookie}`)
  const testSessionsAfter = await countSessions(testLearner.id)
  assert.equal(testSessionsAfter, testSessionsBefore + 1)

  // 7. Admin can still log in via payload.login (existing path unchanged)
  const adminLogin = await payload.login({ collection: 'users', data: credentials })
  assert.ok(adminLogin.user)
  assert.equal(adminLogin.user.role, 'admin')

  // Race case A: eligible learner becomes admin between lookup and login
  const raceALearner = await payload.create({
    collection: 'users',
    overrideAccess: false,
    user: admin.user,
    data: { name: 'Race A Learner', email: 'race-a@example.invalid', role: 'learner', disabled: false, testUser: true },
  })
  const raceAPassword = 'race-a-password-123'
  await payload.update({ collection: 'users', id: raceALearner.id, data: { password: raceAPassword }, overrideAccess: true })

  const raceASessionsBefore = await countSessions(raceALearner.id)
  const raceAResp = await handleTestLogin(payload, makeRequest({ email: 'race-a@example.invalid', password: raceAPassword }, serverOrigin), {
    beforeLogin: async (req, userId) => {
      await payload.update({ collection: 'users', id: userId, data: { role: 'admin' }, req, overrideAccess: true })
    },
  })
  assert.equal(raceAResp.status, 401)
  assert.equal(raceAResp.headers.get('Set-Cookie'), null)
  const raceASessionsAfter = await countSessions(raceALearner.id)
  assert.equal(raceASessionsAfter, raceASessionsBefore)
  // Verify the user is still learner with testUser=true (transaction rolled back)
  assert.equal(await getUserRole(raceALearner.id), 'learner')
  assert.equal(await getUserTestUser(raceALearner.id), true)

  // Race case B: eligible learner gets testUser=false between lookup and login
  const raceBLearner = await payload.create({
    collection: 'users',
    overrideAccess: false,
    user: admin.user,
    data: { name: 'Race B Learner', email: 'race-b@example.invalid', role: 'learner', disabled: false, testUser: true },
  })
  const raceBPassword = 'race-b-password-123'
  await payload.update({ collection: 'users', id: raceBLearner.id, data: { password: raceBPassword }, overrideAccess: true })

  const raceBSessionsBefore = await countSessions(raceBLearner.id)
  const raceBResp = await handleTestLogin(payload, makeRequest({ email: 'race-b@example.invalid', password: raceBPassword }, serverOrigin), {
    beforeLogin: async (req, userId) => {
      await payload.update({ collection: 'users', id: userId, data: { testUser: false }, req, overrideAccess: true })
    },
  })
  assert.equal(raceBResp.status, 401)
  assert.equal(raceBResp.headers.get('Set-Cookie'), null)
  const raceBSessionsAfter = await countSessions(raceBLearner.id)
  assert.equal(raceBSessionsAfter, raceBSessionsBefore)
  // Verify the user is still learner with testUser=true (transaction rolled back)
  assert.equal(await getUserRole(raceBLearner.id), 'learner')
  assert.equal(await getUserTestUser(raceBLearner.id), true)

  // Race case C: eligible learner gets disabled=true between lookup and login
  const raceCLearner = await payload.create({
    collection: 'users',
    overrideAccess: false,
    user: admin.user,
    data: { name: 'Race C Learner', email: 'race-c@example.invalid', role: 'learner', disabled: false, testUser: true },
  })
  const raceCPassword = 'race-c-password-123'
  await payload.update({ collection: 'users', id: raceCLearner.id, data: { password: raceCPassword }, overrideAccess: true })

  const raceCSessionsBefore = await countSessions(raceCLearner.id)
  const raceCResp = await handleTestLogin(payload, makeRequest({ email: 'race-c@example.invalid', password: raceCPassword }, serverOrigin), {
    beforeLogin: async (req, userId) => {
      await payload.update({ collection: 'users', id: userId, data: { disabled: true }, req, overrideAccess: true })
    },
  })
  assert.equal(raceCResp.status, 401)
  assert.equal(raceCResp.headers.get('Set-Cookie'), null)
  const raceCSessionsAfter = await countSessions(raceCLearner.id)
  assert.equal(raceCSessionsAfter, raceCSessionsBefore)
  // Verify the user is still learner with testUser=true and not disabled (transaction rolled back)
  assert.equal(await getUserRole(raceCLearner.id), 'learner')
  assert.equal(await getUserTestUser(raceCLearner.id), true)
  assert.equal(await getUserDisabled(raceCLearner.id), false)

  // The same users without hooks still log in successfully (proves rollback left them intact)
  const raceASuccess = await handleTestLogin(payload, makeRequest({ email: 'race-a@example.invalid', password: raceAPassword }, serverOrigin))
  assert.equal(raceASuccess.status, 200)
  assert.ok(raceASuccess.headers.get('Set-Cookie'))
  assert.equal(await countSessions(raceALearner.id), raceASessionsBefore + 1)

  const raceBSuccess = await handleTestLogin(payload, makeRequest({ email: 'race-b@example.invalid', password: raceBPassword }, serverOrigin))
  assert.equal(raceBSuccess.status, 200)
  assert.ok(raceBSuccess.headers.get('Set-Cookie'))
  assert.equal(await countSessions(raceBLearner.id), raceBSessionsBefore + 1)

  const raceCSuccess = await handleTestLogin(payload, makeRequest({ email: 'race-c@example.invalid', password: raceCPassword }, serverOrigin))
  assert.equal(raceCSuccess.status, 200)
  assert.ok(raceCSuccess.headers.get('Set-Cookie'))
  assert.equal(await countSessions(raceCLearner.id), raceCSessionsBefore + 1)

  // Race F (the Codex case): a change commits on a separate connection after Payload's
  // login read but before its snapshot write, so the transaction sees its own stale values.
  const raceFCases = [
    {
      label: 'role',
      email: 'race-f-role@example.invalid',
      updateSql: "UPDATE users SET role = 'admin' WHERE id = $1",
      assertCommitted: async (id: number) => assert.equal(await getUserRole(id), 'admin'),
    },
    {
      label: 'test_user',
      email: 'race-f-test-user@example.invalid',
      updateSql: 'UPDATE users SET test_user = false WHERE id = $1',
      assertCommitted: async (id: number) => assert.equal(await getUserTestUser(id), false),
    },
    {
      label: 'disabled',
      email: 'race-f-disabled@example.invalid',
      updateSql: 'UPDATE users SET disabled = true WHERE id = $1',
      assertCommitted: async (id: number) => assert.equal(await getUserDisabled(id), true),
    },
  ]

  for (const raceF of raceFCases) {
    const learner = await payload.create({
      collection: 'users',
      overrideAccess: false,
      user: admin.user,
      data: { name: `Race F ${raceF.label}`, email: raceF.email, role: 'learner', disabled: false, testUser: true },
    })
    const password = `race-f-${raceF.label}-password-123`
    await payload.update({ collection: 'users', id: learner.id, data: { password }, overrideAccess: true })

    const learnerId: number = learner.id
    const sessionsBefore = await countSessions(learnerId)
    const wrapper = interceptLoginUserRead(learnerId, async () => {
      await payload.db.pool.query(raceF.updateSql, [learnerId])
    })

    const response = await handleTestLogin(payload, makeRequest({ email: raceF.email, password }, serverOrigin))
      .finally(() => wrapper.restore())

    assert.equal(wrapper.fired(), true, `race F ${raceF.label}: db.findOne wrapper did not fire`)
    assert.equal(response.status, 401, `race F ${raceF.label}: expected 401`)
    assert.equal(response.headers.get('Set-Cookie'), null, `race F ${raceF.label}: unexpected Set-Cookie`)
    assert.equal(await countSessions(learnerId), sessionsBefore, `race F ${raceF.label}: session count changed`)
    await raceF.assertCommitted(learnerId)
  }

  // Race E: force the blocked-writer branch deterministically, without sleeps. Once
  // assertTestLoginEligible has run, the login transaction holds a SELECT ... FOR UPDATE
  // row lock. A separate reserved client starts its UPDATE in the afterLogin seam and
  // must wait on that lock until login commits; the committed re-check still sees the
  // eligible committed row, so login commits and the writer then applies its change.
  const raceELearner = await payload.create({
    collection: 'users',
    overrideAccess: false,
    user: admin.user,
    data: { name: 'Race E Learner', email: 'race-e@example.invalid', role: 'learner', disabled: false, testUser: true },
  })
  const raceEPassword = 'race-e-password-123'
  await payload.update({ collection: 'users', id: raceELearner.id, data: { password: raceEPassword }, overrideAccess: true })

  const learnerId: number = raceELearner.id
  const raceESessionsBefore = await countSessions(learnerId)

  let raceEClient: PoolClient | null = null
  let raceEUpdate: Promise<QueryResult> | null = null
  let raceEObservedWaiting = false
  let raceEObservationError: unknown = null
  let raceECleanupError: unknown = null
  let raceEUpdateRowCount: number | null = null

  let raceEResponse: Response
  try {
    // Reserve a client outside the pool so the committed re-check and the lock probes
    // use other connections; this client stays busy with the pending UPDATE.
    raceEClient = await payload.db.pool.connect()
    const pidResult = await raceEClient.query<{ pid: number }>('SELECT pg_backend_pid()::int AS pid')
    const writerPid = pidResult.rows[0]?.pid
    assert.ok(typeof writerPid === 'number', 'race E: could not read the writer backend pid')

    raceEResponse = await handleTestLogin(
      payload,
      makeRequest({ email: 'race-e@example.invalid', password: raceEPassword }, serverOrigin),
      {
        afterLogin: async () => {
          // Intentionally not awaited here: the writer must block on the login tx's lock.
          const pending = raceEClient!.query("UPDATE users SET role = 'admin' WHERE id = $1", [learnerId])
          raceEUpdate = pending
          // Attach a handler immediately so a rejection can never be unhandled while
          // login is still in flight; its outcome is checked after cleanup.
          void pending.catch(() => undefined)

          try {
            raceEObservedWaiting = await observeBlockedTestLoginWriter(writerPid)
            if (!raceEObservedWaiting) {
              throw new Error('race E: competing UPDATE was never observed waiting on the login lock')
            }
          } catch (error) {
            // handleTestLogin swallows hook errors and answers 401; keep the failure here.
            raceEObservationError = error
            throw error
          }
        },
      }
    )
  } finally {
    // The login transaction has now committed or rolled back, so the UPDATE can finish.
    // The deadline is a failure bound for cleanup only, not race synchronization.
    if (raceEUpdate) {
      try {
        const result: QueryResult = await withDeadline<QueryResult>(raceEUpdate, 5000, 'race E: UPDATE cleanup timed out')
        raceEUpdateRowCount = result.rowCount
      } catch (error) {
        raceECleanupError = error
      }
    }
    if (raceEClient) {
      // With a failed cleanup the client may still be busy: pass an error so the pool
      // destroys it instead of returning a possibly-broken connection.
      raceEClient.release(raceECleanupError instanceof Error ? raceECleanupError : undefined)
      raceEClient = null
    }
  }

  // Assertions outside the hook: anything thrown inside it was caught by handleTestLogin,
  // so surface it explicitly along with the observed wait.
  if (raceEObservationError) throw raceEObservationError
  if (raceECleanupError) throw raceECleanupError
  assert.equal(raceEObservedWaiting, true, 'race E: competing UPDATE was never observed waiting on the login transaction lock')
  assert.equal(raceEUpdateRowCount, 1, 'race E: competing UPDATE must affect exactly one row')
  assert.equal(raceEResponse.status, 200, `race E: expected 200, got ${raceEResponse.status}`)
  assert.ok(raceEResponse.headers.get('Set-Cookie'), 'race E: 200 must set a cookie')
  assert.equal(await countSessions(learnerId), raceESessionsBefore + 1, 'race E: 200 must add exactly one session')
  assert.equal(await getUserRole(learnerId), 'admin', 'race E: competing change must be committed')

  const raceESessionsAfter = await countSessions(learnerId)
  const raceELaterResponse = await handleTestLogin(payload, makeRequest({ email: 'race-e@example.invalid', password: raceEPassword }, serverOrigin))
  assert.equal(raceELaterResponse.status, 401, 'race E: later login must be refused')
  assert.equal(raceELaterResponse.headers.get('Set-Cookie'), null, 'race E: later login must not set a cookie')
  assert.equal(await countSessions(learnerId), raceESessionsAfter, 'race E: later login must not add a session')

  // Native payload.login for eligible test learner must be rejected (production only allows via handleTestLogin)
  const testLearnerSessionsBeforeNative = await countSessions(testLearner.id)
  await assert.rejects(
    payload.login({ collection: 'users', data: { email: 'test-learner@example.invalid', password: testPassword } }),
    /האימייל או הסיסמה שגויים|Invalid login credentials/
  )
  const testLearnerSessionsAfterNative = await countSessions(testLearner.id)
  assert.equal(testLearnerSessionsAfterNative, testLearnerSessionsBeforeNative, 'native login must not create a session')

  // Same credentials through handleTestLogin still work
  const successResp2 = await handleTestLogin(payload, makeRequest({ email: 'test-learner@example.invalid', password: testPassword }, serverOrigin))
  assert.equal(successResp2.status, 200)
  assert.ok(successResp2.headers.get('Set-Cookie'))
  assert.equal(await countSessions(testLearner.id), testLearnerSessionsAfterNative + 1)

  // Direct guard check: admin login with testLoginOnly context must reject
  const adminSessionsBeforeGuard = await countSessions(admin.user.id)
  const adminReq = await createLocalReq({ context: { [testLoginContext]: true } }, payload)
  try {
    await payload.login({ collection: 'users', data: credentials, req: adminReq })
    assert.fail('Expected admin login with testLoginOnly context to throw')
  } catch (error) {
    // Should throw APIError
    assert.ok(error instanceof Error)
  }
  const adminSessionsAfterGuard = await countSessions(admin.user.id)
  assert.equal(adminSessionsAfterGuard, adminSessionsBeforeGuard)

  // Same admin login without context still works
  const adminLogin2 = await payload.login({ collection: 'users', data: credentials })
  assert.ok(adminLogin2.user)
  assert.equal(adminLogin2.user.role, 'admin')

  console.log('PASS test-login-db: admin rejected, non-test learner rejected, disabled test learner rejected, wrong password rejected quickly, foreign origin rejected, test learner accepted with cookie and session, admin login unchanged, native payload.login for test learner rejected, handleTestLogin still works, race A/B/C rejected with rollback, race F (role/test_user/disabled) rejected with committed change preserved, race E blocked writer observed and committed after login, direct guard check passed')
} finally {
  await payload.destroy()
}