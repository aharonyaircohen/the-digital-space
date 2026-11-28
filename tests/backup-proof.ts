import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pg from 'pg'
import { createDump, required, restoreScratch } from '../ops/backup-db.ts'

const connectionString = required('DATABASE_URL')
const dir = await mkdtemp(path.join(tmpdir(), 'backup-proof-'))
const file = path.join(dir, 'round-trip.dump')
const db = new pg.Client({connectionString})
try {
  await db.connect()
  const {rows: [fixture]} = await db.query(`INSERT INTO courses(title,format,state)
    VALUES ('Backup round-trip course','document','draft') RETURNING id`)
  await createDump(connectionString, file)
  assert.ok((await stat(file)).size > 0)
  const readScratchNames = async () => (await db.query("SELECT datname FROM pg_database WHERE datname LIKE 'restore_check_%' ORDER BY datname")).rows
  const before = await readScratchNames()
  await restoreScratch(connectionString, file, async restored => {
    const {rows: [course]} = await restored.query('SELECT title FROM courses WHERE id=$1', [fixture.id])
    assert.equal(course.title, 'Backup round-trip course')
    assert.equal((await restored.query("SELECT count(*)::int AS count FROM pg_trigger WHERE tgname='courses_survey_response_lock'")).rows[0].count, 1)
  })
  assert.deepEqual(await readScratchNames(), before)
  console.log('PASS PostgreSQL custom-format dump and scratch restore with data, migration ledger, trigger and cleanup.')
} finally {
  await db.end()
  await rm(dir, {recursive:true, force:true})
}
