import {readFile} from 'node:fs/promises'
import {getPayload} from 'payload'
import config from '../payload.config.ts'
const proof=process.env.CMS_PHASE2_LEGACY_PROOF
if(!proof||!['surveys','course-overview','content-visibility'].includes(proof)||!process.env.TMPDIR?.includes('cms-phase2-proof')||process.env.EMAIL_SENDING_ENABLED!=='false') throw new Error('Owned legacy fixture only')
const url=new URL(process.env.DATABASE_URL || '')
if(url.hostname!=='127.0.0.1'||url.port!=='55473'||url.pathname!==`/cms_phase2_${proof.replaceAll('-','_')}`) throw new Error('Owned disposable database required')
const payload=await getPayload({config})
// Schema-push intentionally omits the private OAuth tables. Install the exact
// retained migration CREATE statements on this invocation's fresh fixture DB.
const migration=await readFile(new URL('../migrations/20261125_182533_add_google_learner_subject.ts',import.meta.url),'utf8')
for(const table of ['google_learner_attempts','google_learner_sessions']) {
 const start=migration.indexOf(`CREATE TABLE "${table}"`)
 const end=migration.indexOf(');',start)+2
 await payload.db.pool.query(migration.slice(start,end))
}
// Match established integer migrations that Payload's generic number fields
// represent as numeric in schema-push fixtures. No application schema changes.
await payload.db.pool.query('ALTER TABLE lesson_progress ALTER COLUMN last_position_seconds TYPE integer; ALTER TABLE lessons ALTER COLUMN duration_seconds TYPE integer')
await import(`./${proof}-db.ts`)
