#!/usr/bin/env node
'use strict'
// Installed entry points at an explicitly selected reviewed fixed checkout.
const path=require('node:path')
const fs=require('node:fs')
const {spawnSync}=require('node:child_process')
const root=process.env.LESSON_LINK_REPO
if(!root||!path.isAbsolute(root)||!fs.existsSync(path.join(root,'ops/qa/lesson-resources.playwright.config.cjs')))throw Error('LESSON_LINK_REPO must name the reviewed checkout')
const cli=path.join(path.dirname(require.resolve('playwright/package.json')),'cli.js')
const result=spawnSync(process.execPath,[cli,'test','--config',path.join(root,'ops/qa/lesson-resources.playwright.config.cjs'),'--workers=1'],{cwd:root,stdio:'inherit',timeout:150000,env:{...process.env,NODE_PATH:process.env.NODE_PATH||'/srv/ops/qa/node_modules'}})
process.exitCode=result.status===0?0:1
