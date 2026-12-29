import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtempSync, readFileSync, existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import pg from 'pg'

const bin = process.env.PG_BIN ?? '/usr/lib/postgresql/16/bin'
const migration = readFileSync(new URL('../deployment/chronic-dehydration-clean-slug.sql', import.meta.url), 'utf8')
test('data-only slug migration replays, preserves enrollment ID and aborts current/version collisions', {skip: !existsSync(join(bin, 'initdb'))}, async () => {
  const scratch = mkdtempSync(join(tmpdir(), 't100-slug-'))
  const port = 55738
  const run = (name, args) => execFileSync(join(bin, name), args, {encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe']})
  run('initdb', ['-D', join(scratch, 'db'), '-U', 'course_dev', '--auth=trust', '--no-instructions'])
  run('pg_ctl', ['-D', join(scratch, 'db'), '-l', join(scratch, 'postgres.log'), '-o', `-p ${port} -h 127.0.0.1 -k ${scratch}`, '-w', 'start'])
  const client = new pg.Client({host: '127.0.0.1', port, user: 'course_dev', database: 'postgres'})
  try {
    await client.connect()
    await client.query(`CREATE TABLE courses(id integer PRIMARY KEY, slug varchar UNIQUE, state text, title text);
      CREATE TABLE enrollments(id integer PRIMARY KEY, course_id integer REFERENCES courses(id));
      INSERT INTO courses VALUES(4,'chronic-dehydration-1','published','Synthetic course');
      INSERT INTO enrollments VALUES(50,4)`)
    const before = (await client.query('SELECT * FROM courses')).rows[0]
    await client.query(migration)
    await client.query(migration)
    assert.deepEqual((await client.query('SELECT * FROM courses')).rows, [{...before, slug: 'chronic-dehydration'}])
    assert.deepEqual((await client.query('SELECT * FROM enrollments')).rows, [{id:50, course_id:4}])
    await client.query("INSERT INTO courses VALUES(5,'chronic-dehydration-1','draft','Collision')")
    const collision = (await client.query('SELECT * FROM courses ORDER BY id')).rows
    await assert.rejects(client.query(migration), /TASKS100_SLUG_COLLISION/)
    assert.deepEqual((await client.query('SELECT * FROM courses ORDER BY id')).rows, collision)
    await client.query("UPDATE courses SET slug='unrelated' WHERE id=5; UPDATE courses SET slug='chronic-dehydration-1' WHERE id=4; CREATE TABLE _courses_v(id integer PRIMARY KEY,parent_id integer,version_slug varchar); INSERT INTO _courses_v VALUES(1,5,'chronic-dehydration')")
    await assert.rejects(client.query(migration), /TASKS100_VERSION_SLUG_COLLISION/)
    assert.equal((await client.query('SELECT slug FROM courses WHERE id=4')).rows[0].slug, 'chronic-dehydration-1')
    await client.query('UPDATE _courses_v SET parent_id=4')
    await client.query("INSERT INTO _courses_v VALUES(2,4,'chronic-dehydration-1')")
    await client.query(migration)
    await client.query(migration)
    assert.deepEqual((await client.query('SELECT DISTINCT version_slug FROM _courses_v')).rows, [{version_slug:'chronic-dehydration'}])
    assert.deepEqual((await client.query('SELECT * FROM enrollments')).rows, [{id:50, course_id:4}])
  } finally {
    await client.end()
    run('pg_ctl', ['-D', join(scratch, 'db'), '-m', 'fast', '-w', 'stop'])
  }
})
