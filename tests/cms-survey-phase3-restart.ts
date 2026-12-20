import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config.ts'

const url=new URL(process.env.DATABASE_URL || '')
if(url.hostname!=='127.0.0.1'||url.port!=='55473'||url.pathname!=='/cms_phase2_phase3'||process.env.EMAIL_SENDING_ENABLED!=='false')throw new Error('Disposable Phase3 only')
const payload=await getPayload({config})
try {
 const db=payload.db.pool
 const columns=(await db.query("SELECT attname,attnotnull FROM pg_attribute WHERE attrelid='survey_revisions'::regclass AND attname IN ('revision','raw_questions','envelope_provenance','schema_hash')")).rows
 assert.equal(columns.length,4)
 assert.ok(columns.every(column=>column.attnotnull),'Server generated evidence remains NOT NULL after repeated Payload schema push')
 const types=(await db.query("SELECT table_name,column_name,data_type FROM information_schema.columns WHERE table_name IN ('survey_revisions','survey_assignments') AND column_name IN ('status','stage','target_type')")).rows
 assert.equal(types.length,3)
 assert.ok(types.every(column=>['character varying','text'].includes(column.data_type)),'Existing text columns must not become Payload select enums')
 const hashes=(await db.query("SELECT count(*)::int AS n FROM survey_revisions WHERE schema_hash='pending-server-hash' OR raw_questions IS NULL OR envelope_provenance IS NULL")).rows[0].n
 assert.equal(hashes,0,'Validation placeholders never persist')
 console.log('PASS Phase3 same-DB restart preserves required revision evidence, existing text SQL types and server-only normalization')
} finally {await payload.destroy()}
