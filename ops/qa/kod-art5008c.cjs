'use strict'
// Run only the versioned, loopback-only responsive article regression.
const fs = require('node:fs')
const path = require('node:path')
const {spawnSync} = require('node:child_process')
const root = process.env.ARTICLE_QA_REPO
if (!root || !path.isAbsolute(root)) throw new Error('Set ARTICLE_QA_REPO to the absolute candidate checkout')
const test = path.join(root, 'ops/qa/article-hero-responsive.browser.test.cjs')
if (!fs.statSync(test).isFile()) throw new Error('Versioned article regression missing')
const result = spawnSync(process.execPath, ['--test', test], {
  cwd: root, stdio: 'inherit', timeout: 120000,
  env: {...process.env, NODE_OPTIONS: '--max-old-space-size=1536', EMAIL_SENDING_ENABLED: 'false', NODE_PATH: '/srv/ops/qa/node_modules', PLAYWRIGHT_BROWSERS_PATH: '/srv/ops/qa/browsers'},
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
