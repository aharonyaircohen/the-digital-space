'use strict'
// Preload before Payload/Next. Never open any dotenv file, even for discovery.
const fs = require('node:fs')
const path = require('node:path')
const {fileURLToPath}=require('node:url')
const {syncBuiltinESMExports} = require('node:module')
const unit = process.env.TASK114_UNIT === '1'
const database = unit ? null : new URL(process.env.DATABASE_URL || '')
if (!unit && (process.env.APP_ENV !== 'local' || process.env.EMAIL_SENDING_ENABLED !== 'false'
  || database.hostname !== '127.0.0.1' || database.port !== '55494'
  || database.pathname !== '/task114' || database.username !== 'task114')) throw Error('Task114 owned local fixture required')
const isEnv = file => {
  const name=file instanceof URL ? fileURLToPath(file) : Buffer.isBuffer(file) ? file.toString() : file
  if(unit && name === path.resolve(__dirname,'../../.env.example'))return false
  return typeof name === 'string' && /^\.env(?:\.|$)/.test(path.basename(name))
}
const absent = () => Object.assign(new Error('Local QA excludes dotenv files'), {code:'ENOENT'})
for (const key of (unit ? ['readFileSync','openSync'] : ['readFileSync','statSync','lstatSync','accessSync','openSync'])) {
  const original = fs[key]
  fs[key] = function(file,...args) {if(isEnv(file))throw absent(); return original.call(this,file,...args)}
}
const exists = fs.existsSync
fs.existsSync = function(file) {return !isEnv(file) && exists.call(this,file)}
for (const key of ['readFile','stat','lstat','access','open']) {
  const original = fs[key]
  fs[key] = function(file,...args) {if(isEnv(file)){queueMicrotask(()=>args.at(-1)(absent()));return} return original.call(this,file,...args)}
  const promiseOriginal = fs.promises[key]
  fs.promises[key] = async function(file,...args) {if(isEnv(file))throw absent();return promiseOriginal.call(this,file,...args)}
}
syncBuiltinESMExports()
require('../../.github/scripts/ci-loopback.cjs')

// Retained pnpm trees can contain peer variants of Payload UI. A custom field
// and the Admin shell must share React contexts. Normalize only this guarded,
// disposable QA build to the shell's installed UI entry; never mutate modules.
if (!unit) require('./task114-ui-resolution.cjs')
