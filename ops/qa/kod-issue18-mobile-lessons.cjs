#!/usr/bin/env node
'use strict'
// Local synthetic proof only. No live accounts, external messages or deployment.
const path=require('node:path')
const fs=require('node:fs')
const {spawnSync}=require('node:child_process')
const repo=process.env.MOBILE_LESSONS_REPO||'/srv/codex/repos/the-digital-space'
if(!path.isAbsolute(repo)||!fs.existsSync(path.join(repo,'ops/qa/mobile-lessons.browser.test.cjs')))throw Error('MOBILE_LESSONS_REPO must name the reviewed checkout')
const result=spawnSync(process.execPath,['--test',path.join(repo,'ops/qa/mobile-lessons.browser.test.cjs')],{cwd:repo,stdio:'inherit',timeout:150000,env:{...process.env,NODE_PATH:process.env.NODE_PATH||'/srv/ops/qa/node_modules',PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH||'/srv/ops/qa/browsers'}})
process.exitCode=result.status===0?0:1
