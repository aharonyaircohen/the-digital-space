'use strict'
// Fixture process only: map the synthetic Render-shaped DB name to its owned
// loopback server and block other outbound TCP, including provider integrations.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Synchronous Node preload.
const {Socket} = require('node:net')
const original = Socket.prototype.connect
const local = new Set(['localhost', '127.0.0.1', '::1', '::ffff:127.0.0.1'])
Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0]
  if ((first && typeof first === 'object' && first.path !== undefined) || (typeof first === 'string' && !/^\d+$/.test(first))) return original.apply(this, args)
  if (first && typeof first === 'object' && first.host === 'dpg-gatefixture-a') first.host = '127.0.0.1'
  if (args[1] === 'dpg-gatefixture-a') args[1] = '127.0.0.1'
  const host = (first && typeof first === 'object' ? first.host : typeof args[1] === 'string' ? args[1] : null) || 'localhost'
  if (!local.has(host.toLowerCase())) throw Error('Gate fixture blocked non-loopback TCP')
  return original.apply(this, args)
}
