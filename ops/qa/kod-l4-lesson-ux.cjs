#!/usr/bin/env node
'use strict'
// Installed entry: run only the repository-owned, loopback/inert-provider proof.
// Live staging needs its normal password gate + verified learner6; never bypass it.
const path=require('node:path')
const fs=require('node:fs')
const {spawnSync}=require('node:child_process')
const repo=process.env.LESSON_UX_REPO
if(!repo||!path.isAbsolute(repo)||!fs.existsSync(path.join(repo,'ops/qa/lesson-ux.browser.test.cjs')))throw Error('LESSON_UX_REPO must name the reviewed checkout')
const result=spawnSync(process.execPath,['--test',path.join(repo,'ops/qa/lesson-ux.browser.test.cjs')],{cwd:repo,stdio:'inherit',timeout:150000,env:{...process.env,NODE_PATH:process.env.NODE_PATH||'/srv/ops/qa/node_modules',PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH||'/srv/ops/qa/browsers'}})
process.exitCode=result.status===0?0:1
