/* eslint-disable @typescript-eslint/no-require-imports -- Disposable QA preload. */
'use strict'
const fs = require('node:fs')
const Module = require('node:module')
const shellRequire = Module.createRequire(fs.realpathSync(require.resolve('@payloadcms/next/layouts')))
const shellUI = fs.realpathSync(shellRequire.resolve('@payloadcms/ui'))
const projectUI = fs.realpathSync(require.resolve('@payloadcms/ui'))
if (shellUI !== projectUI) {
  const configFile = require.resolve('next/dist/server/config')
  const load = Module._load
  const wrappers = new WeakMap()
  Module._load = function(request, parent) {
    const result = load.apply(this, arguments)
    if (!/(?:^|\/)config(?:\.js)?$/.test(request) || Module._resolveFilename(request, parent) !== configFile) return result
    if (!wrappers.has(result)) wrappers.set(result, new Proxy(result, {get(target, key, receiver) {
      if (key !== 'default') return Reflect.get(target, key, receiver)
      return async (...args) => {
        const config = await target.default(...args)
        const webpack = config.webpack
        config.webpack = (value, options) => {
          const configured = webpack ? webpack(value, options) : value
          return {...configured, resolve:{...configured.resolve, alias:{...configured.resolve?.alias, '@payloadcms/ui$':shellUI}}}
        }
        return config
      }
    }}))
    return wrappers.get(result)
  }
  console.error('Local QA: aligned retained Payload UI peer variants without changing dependencies')
}
