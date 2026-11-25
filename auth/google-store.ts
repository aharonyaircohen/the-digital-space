import { createHash, randomBytes } from 'node:crypto'
import { JWTAuthentication, type AuthStrategy, type Payload } from 'payload'
import { googlePilot } from './google-config'

export const googleAttemptCookie = '__Host-tds-google-attempt'
export const googleSessionCookie = '__Host-tds-google-session'
export const attemptLifetime = 300
export const sessionLifetime = 6 * 60 * 60
export const sessionIdle = 30 * 60
export const opaque = () => randomBytes(32).toString('base64url')
const token = /^[\w-]{43}$/
const hash = (s: string) => createHash('sha256').update(s).digest('hex')

export function requestCookie(request: Pick<Request, 'headers'>, name: string): string | null {
  const matches = (request.headers.get('cookie') || '').split(';').map(s => s.trim()).filter(s => s.startsWith(name + '='))
  return matches.length === 1 ? matches[0].slice(name.length + 1) : null
}
export function secureCookie(name: string, value: string, age: number, sameSite: 'None' | 'Lax') {
  return `${name}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=${sameSite}`
}
export function store(payload: Payload, generation: string) {
  const query = payload.db.pool.query.bind(payload.db.pool)
  return {
    async createAttempt(browser: string, nonce: string, next: string, previous: string | null) {
      await query('DELETE FROM google_learner_attempts WHERE expires_at <= now()')
      const {rowCount} = await query(`INSERT INTO google_learner_attempts(browser_hash, nonce_hash, return_path, expires_at, prior_session_hash, session_generation)
        SELECT $1,$2,$3,now()+ $4 * interval '1 second',$5,$6 WHERE (SELECT count(*) FROM google_learner_attempts) < 300
        ON CONFLICT (browser_hash) DO UPDATE SET nonce_hash=EXCLUDED.nonce_hash, return_path=EXCLUDED.return_path,
          expires_at=EXCLUDED.expires_at, prior_session_hash=EXCLUDED.prior_session_hash, session_generation=EXCLUDED.session_generation`, [hash(browser), hash(nonce), next, attemptLifetime, previous && token.test(previous) ? hash(previous) : null, generation])
      if (rowCount !== 1) throw new Error('Preview attempt capacity reached')
    },
    async hasAttempt(browser: string) {
      if (!token.test(browser)) return false
      const { rows } = await query('SELECT 1 FROM google_learner_attempts WHERE browser_hash=$1 AND session_generation=$2 AND expires_at>now()', [hash(browser), generation])
      return rows.length === 1
    },
    async consumeAttempt(browser: string, nonce: string): Promise<{next: string; previousHash: string | null} | null> {
      if (!token.test(browser) || !token.test(nonce)) return null
      const { rows } = await query('DELETE FROM google_learner_attempts WHERE browser_hash=$1 AND nonce_hash=$2 AND session_generation=$3 AND expires_at>now() RETURNING return_path, prior_session_hash', [hash(browser), hash(nonce), generation])
      return rows[0] ? {next: rows[0].return_path, previousHash: rows[0].prior_session_hash} : null
    },
    async resolveLearner(sub: string, email: string) {
      const bySub = () => payload.find({collection: 'users', where: {googleSubject: {equals: sub}}, limit: 1, depth: 0, overrideAccess: true})
      const existing = (await bySub()).docs[0]
      if (existing) return existing.role === 'learner' ? existing : null
      if ((await payload.count({collection: 'users', where: {email: {equals: email}}, overrideAccess: true})).totalDocs) return null
      if (!(await payload.count({collection: 'users', where: {role: {equals: 'admin'}}, overrideAccess: true})).totalDocs) return null
      try {
        // Password is never shown or stored outside Payload's hash. The pilot creates learners only.
        return await payload.create({collection: 'users', overrideAccess: true, depth: 0,
          context: {googleLearnerProvisioning: true}, data: {email, password: opaque(), role: 'learner', googleSubject: sub}})
      } catch (error) {
        const raced = (await bySub()).docs[0]
        if (raced) return raced.role === 'learner' ? raced : null
        if ((await payload.count({collection: 'users', where: {email: {equals: email}}, overrideAccess: true})).totalDocs) return null
        throw error
      }
    },
    async issue(userID: number) {
      const id = opaque()
      await query('DELETE FROM google_learner_sessions WHERE expires_at <= now() OR idle_until <= now()')
      await query(`INSERT INTO google_learner_sessions(session_hash, user_id, expires_at, idle_until, session_generation)
        VALUES($1,$2,now()+$3 * interval '1 second',now()+$4 * interval '1 second',$5)`, [hash(id), userID, sessionLifetime, sessionIdle, generation])
      return id
    },
    async revokePrevious(value: string | null) {
      if (value && /^[a-f0-9]{64}$/.test(value)) await query('DELETE FROM google_learner_sessions WHERE session_hash=$1', [value])
    },
    async canReadCourse(id: number, course: number) {
      const { rows } = await query(`SELECT 1 FROM enrollments e JOIN courses c ON c.id=e.course_id
        WHERE e.user_id=$1 AND c.id=$2 AND c.state='published' LIMIT 1`, [id, course])
      return rows.length > 0
    },
    async revoke(id: string | null) {
      if (id && token.test(id)) await query('DELETE FROM google_learner_sessions WHERE session_hash=$1', [hash(id)])
    },
    async userID(id: string | null, allowedEmails: readonly string[]): Promise<number | null> {
      if (!id || !token.test(id)) return null
      const { rows } = await query(`UPDATE google_learner_sessions AS session
        SET idle_until=LEAST(session.expires_at, now()+$3 * interval '1 second')
        FROM users AS learner WHERE learner.id=session.user_id AND session.session_hash=$1
          AND session.session_generation=$2 AND session.expires_at>now() AND session.idle_until>now()
          AND learner.role='learner' AND learner.google_subject IS NOT NULL AND lower(learner.email)=ANY($4::text[])
        RETURNING session.user_id`, [hash(id), generation, sessionIdle, allowedEmails])
      return rows[0]?.user_id ?? null
    },
  }
}

export const googleLearnerStrategy: AuthStrategy = {
  name: 'google-learner-session',
  async authenticate({ headers, payload, req, isGraphQL }) {
    const settings = googlePilot()
    if (!settings) return {user: null}
    const browser = requestCookie({headers}, googleSessionCookie)
    if (!browser) return {user: null}
    // The Google cookie must not take precedence over an existing native/admin session.
    const native = await JWTAuthentication({headers, payload, req, isGraphQL})
    if (native.user) return native
    const id = await store(payload, settings.generation).userID(browser, [...settings.allowlist])
    if (!id) return {user: null}
    const { docs } = await payload.find({collection: 'users', where: {and: [{id: {equals: id}}, {role: {equals: 'learner'}}]}, depth: 0, limit: 1, overrideAccess: true,
      select: { email: true, role: true, createdAt: true, updatedAt: true }})
    const learner = docs[0]
    return {user: learner && settings.allowlist.has(learner.email.trim().toLowerCase())
      ? {...learner, collection: 'users', _strategy: 'google-learner-session'} : null}
  },
}
