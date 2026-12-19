import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {test} from 'node:test'

const runner = new URL('./run-cms-lifecycle.sh', import.meta.url)
const source = readFileSync(runner, 'utf8')
const cleanup = source.slice(source.indexOf('cleanup() {'), source.indexOf('trap cleanup'))

function bash(script, env = {}) {
  return spawnSync('bash', ['-c', script], {encoding: 'utf8', timeout: 5000, env: {...process.env, ...env}})
}

test('cleanup tolerates live, exited and already-cleaned children without masking failures', () => {
  for (const child of ['sleep 30', 'exit 0']) {
    const result = bash(`set -euo pipefail\n${cleanup}
      (${child}) & db_pid=$!
      ${child === 'exit 0' ? 'wait "$db_pid"' : ':'}
      cleanup
      cleanup
      [[ -z "$db_pid" ]]
      trap cleanup EXIT
      exit 42`)
    assert.equal(result.status, 42, result.stderr)
    assert.equal(result.stderr, '')
  }
})

function runFixture({databaseExit = false, testExit = 0} = {}) {
  // Retain these small disposable fixtures, like the real proof runner does.
  const root = mkdtempSync(join(tmpdir(), 'cms-runner-'))
  const bin = join(root, 'bin')
  const scratch = join(root, 'cms-phase1-proof', 'job')
  mkdirSync(bin)
  mkdirSync(scratch, {recursive: true})
  const commands = {
    id: 'echo 1000',
    initdb: 'exit 0',
    postgres: databaseExit ? 'echo "fixture startup failure" >&2; exit 17' : 'exec /bin/sleep 30',
    pg_isready: databaseExit ? '/bin/sleep 0.1; exit 1' : 'exit 0',
    createdb: 'exit 0',
    node: `exit ${testExit}`,
  }
  for (const [name, body] of Object.entries(commands)) {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`, {mode: 0o755})
  }
  return spawnSync('bash', [runner.pathname], {
    encoding: 'utf8', timeout: 5000,
    env: {...process.env, PG_BIN: bin, TMPDIR: scratch, PATH: `${bin}:${process.env.PATH}`},
  })
}

test('an exited database fails with its startup diagnostic instead of a kill error', () => {
  const result = runFixture({databaseExit: true})
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /Disposable PostgreSQL exited before readiness/)
  assert.match(result.stderr, /fixture startup failure/)
  assert.doesNotMatch(result.stderr, /kill:|No such process/)
})

test('the runner preserves success and the integration failure exit code during cleanup', () => {
  for (const testExit of [0, 42]) {
    const result = runFixture({testExit})
    assert.equal(result.status, testExit, result.stderr)
    assert.equal(result.stderr, '')
  }
})
