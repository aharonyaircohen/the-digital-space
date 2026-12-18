'use strict'
// Candidate-only real-component QA; never connects to staging or production.
// Before any bot sends email/messages outside the team, buys, publishes or deletes,
// stop for approval unless the brief explicitly states Aharon approved that action.
const {spawnSync} = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const candidate = '/srv/codex/projects/kod-mob-drawer-work/repo'
const shots = path.resolve(candidate, '../shots')
const result = spawnSync(process.execPath, ['--test', path.join(candidate, 'ops/qa/mobile-drawer.browser.test.cjs')], {
  cwd: candidate,
  env: {...process.env, NODE_PATH: '/srv/ops/qa/node_modules', QA_CHROMIUM_PATH: process.env.QA_CHROMIUM_PATH || '/usr/bin/google-chrome', DRAWER_SHOTS: shots},
  encoding: 'utf8', timeout: 100000,
})
fs.mkdirSync(shots, {recursive: true})
fs.writeFileSync(path.resolve(candidate, '../browser.log'), (result.stdout || '') + (result.stderr || ''))
console.log(result.stdout || '')
if (result.stderr) console.error(result.stderr)
if (result.error) console.error(result.error.code)
process.exitCode = result.status === 0 ? 0 : 1
