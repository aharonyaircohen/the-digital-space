import {journeyCaptureDirectory} from '../journey/capture.ts'
import {invitedMasaIdentity} from '../journey/invitation.ts'
import type { AuthStrategy, Payload } from 'payload'
import {qaGoogleSeam,simulationQaIdentity} from './google-qa.ts'
import {paymentSimulationEnabled} from '../simulation/config.ts'
import { courseContent, learnerViewer, systemViewer, visibilitySql } from '../content/visibility.ts'
import { googleConfig } from './google-config.ts'
import { attemptLifetime, googleSessionCookie, hash, isOpaque, opaque, requestCookie, sessionLifetime } from './google-tokens.ts'
import { resolveLearnerIdentity, type Identity } from './learner-identity.ts'

import { isRegistrationOpen } from '../landing/site.ts'
import { createEnrollStudent } from '../students/enroll.ts'
import { studentRepository } from '../students/postgres.ts'

import {chronicDehydrationEntry, chronicDehydrationOpenEnabled} from '../courses/chronic-dehydration-policy.ts'
import {enrollFreeCourse} from '../courses/free-enrollment-postgres.ts'

const generation = 'google-oauth-v1'
const sessionIdle = 30 * 60

export function store(payload: Payload) {
  const pool = payload.db.pool
  return {
    async createAttempt(browser: string, state: string, next: string, previous: string | null) {
      await pool.query('DELETE FROM google_learner_attempts WHERE expires_at <= now()')
      const {rowCount} = await pool.query(`INSERT INTO google_learner_attempts(browser_hash, nonce_hash, return_path, expires_at, prior_session_hash, session_generation)
        SELECT $1,$2,$3,now()+$4 * interval '1 second',$5,$6 WHERE (SELECT count(*) FROM google_learner_attempts) < 300`,
      [hash(browser), hash(state), next, attemptLifetime, isOpaque(previous) ? hash(previous) : null, generation])
      if (rowCount !== 1) throw new Error('Google sign-in attempt capacity reached')
    },
    async consumeAttempt(browser: string, state: string) {
      const {rows} = await pool.query(`DELETE FROM google_learner_attempts WHERE browser_hash=$1 AND nonce_hash=$2
        AND session_generation=$3 AND expires_at>now() RETURNING return_path, prior_session_hash`, [hash(browser), hash(state), generation])
      return rows[0] ? {next: rows[0].return_path, previousHash: rows[0].prior_session_hash} : null
    },
    async signIn(identity: Identity, previousHash: string | null, intent?: string): Promise<{reason: string} | {id: number; session: string; courseId?: number}> {
      const connection = await pool.connect()
      try {
        await connection.query('BEGIN')
        // Serialize first binding for a given Google subject, and lock the user
        // row so competing subjects or an admin unbind cannot race session creation.
        await connection.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['learner-google:' + identity.sub])
        const result = await resolveLearnerIdentity(identity, {
          async bySubject(sub) {
            const {rows} = await connection.query('SELECT id, role, disabled, google_subject FROM users WHERE google_subject=$1 FOR UPDATE', [sub])
            return rows[0]
          },
          async byEmail(email) {
            // Share the student service lock before deciding whether creation is safe.
            await connection.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['student-email:' + email])
            const {rows} = await connection.query('SELECT id, role, disabled, google_subject FROM users WHERE lower(btrim(email))=$1 ORDER BY id LIMIT 2 FOR UPDATE', [email])
            return rows
          },
          async create(email) {
            const result = await createEnrollStudent(studentRepository(connection, true))({
              email, name: email.split('@')[0].slice(0, 120), courseIds: [], source: 'other', marketingConsent: false,
            })
            if (result.studentId == null) throw new Error('Missing Google learner ID')
            return result.studentId
          },
          async bind(id, sub) {
            await connection.query('UPDATE users SET google_subject=$1, google_bound_at=now(), updated_at=now() WHERE id=$2', [sub, id])
          },
        }, isRegistrationOpen() || (intent === chronicDehydrationEntry && chronicDehydrationOpenEnabled()) || await invitedMasaIdentity(connection,identity,intent))
        if ('reason' in result) {
          await connection.query('ROLLBACK')
          return {reason: result.reason}
        }
        // Only the verified, server-derived seam identity can qualify itself. The
        // seam's pre-link guard has already rejected collisions; repeat the exact
        // subject/email binding under the resolver's transaction lock.
        await qualifySimulationLearner(connection,result.id,identity)
        const free = intent === chronicDehydrationEntry ? await enrollFreeCourse(connection, result.id) : null
        if (free && 'reason' in free) {
          await connection.query('ROLLBACK')
          return {reason: free.reason!}
        }
        const session = opaque()
        await connection.query('DELETE FROM google_learner_sessions WHERE expires_at<=now() OR idle_until<=now() OR session_hash=$1', [previousHash])
        await connection.query(`INSERT INTO google_learner_sessions(session_hash, user_id, expires_at, idle_until, session_generation)
          VALUES($1,$2,now()+$3 * interval '1 second',now()+$4 * interval '1 second',$5)`,
        [hash(session), result.id, sessionLifetime, sessionIdle, generation])
        await connection.query('COMMIT')
        return {id: result.id, session, ...(free && 'courseId' in free ? {courseId: free.courseId} : {})}
      } catch (error) {
        await connection.query('ROLLBACK').catch(() => {})
        throw error
      } finally {
        connection.release()
      }
    },
    async canReadAnyCourse(id: number) {
      const parameters = [id]
      const {rows} = await pool.query(`SELECT 1 FROM enrollments e JOIN courses c ON c.id=e.course_id
        WHERE e.revoked_at IS NULL AND e.user_id=$1 AND ${visibilitySql(courseContent, {alias: 'c', parameters}, systemViewer)} LIMIT 1`, parameters)
      return rows.length > 0
    },
    async canReadCourse(id: number, course: number) {
      const viewer = await learnerViewer(pool, id)
      const parameters = [id, course]
      const {rows} = await pool.query(`SELECT 1 FROM enrollments e JOIN courses c ON c.id=e.course_id
        WHERE e.revoked_at IS NULL AND e.user_id=$1 AND c.id=$2 AND ${visibilitySql(courseContent, {alias: 'c', parameters}, viewer)} LIMIT 1`, parameters)
      return rows.length > 0
    },
    async revoke(session: string | null) {
      if (isOpaque(session)) await pool.query('DELETE FROM google_learner_sessions WHERE session_hash=$1', [hash(session)])
    },
    async userID(session: string, touch = true): Promise<number | null> {
      if (!isOpaque(session)) return null
      // Entry GET can inspect the live Google session without extending it.
      const lookup = touch ? `UPDATE google_learner_sessions AS session
        SET idle_until=LEAST(session.expires_at, now()+$3 * interval '1 second') FROM users AS learner`
        : 'SELECT session.user_id FROM google_learner_sessions AS session, users AS learner'
      const {rows} = await pool.query(`${lookup}
        WHERE learner.id=session.user_id AND session.session_hash=$1
          AND session.session_generation=$2 AND session.expires_at>now() AND session.idle_until>now()
          AND learner.role='learner' AND NOT learner.disabled AND learner.google_subject IS NOT NULL
        ${touch ? 'RETURNING session.user_id' : ''}`, touch ? [hash(session), generation, sessionIdle] : [hash(session), generation])
      return rows[0]?.user_id ?? null
    },
  }
}

export const googleLearnerStrategy: AuthStrategy = {
  name: 'google-learner-session',
  async authenticate({headers, payload}) {
    const session = requestCookie({headers}, googleSessionCookie)
    if (!session || (!googleConfig() && !journeyCaptureDirectory())) return {user: null}
    const id = await store(payload).userID(session)
    if (!id) return {user: null}
    const {docs} = await payload.find({collection: 'users', where: {and: [
      {id: {equals: id}}, {role: {equals: 'learner'}}, {disabled: {equals: false}}, {googleSubject: {exists: true}},
    ]}, depth: 0, limit: 1, overrideAccess: true,
    // name is required by the account page, the header and the mobile drawer:
    // without this projection Google learners see no prefill and no display name.
    select: {name: true, email: true, role: true, disabled: true, testUser: true, createdAt: true, updatedAt: true}})
    return {user: docs[0] ? {...docs[0], collection: 'users', _strategy: 'google-learner-session'} : null}
  },
}

/** Called only after verified identity resolution, inside its locked transaction. */
export async function qualifySimulationLearner(connection:Pick<import('../database/transaction.ts').Connection,'query'>,id:number,identity:Identity,env:Readonly<Record<string,string|undefined>>=process.env) {
 if (!paymentSimulationEnabled(env) || !qaGoogleSeam(env) || !simulationQaIdentity(identity)) return
 const {rowCount}=await connection.query(`UPDATE users SET test_user=true
  WHERE id=$1 AND id<>4 AND role='learner' AND disabled=false AND google_subject=$2 AND email=$3`,[id,identity.sub,identity.email])
 if(rowCount!==1)throw new Error('simulation_identity_mismatch')
}
