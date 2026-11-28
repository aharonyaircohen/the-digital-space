// Smoke phase only. Block outbound TCP by default; allow process/Unix socket IPC and localhost.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Node preloads this CommonJS guard synchronously via --require.
const { Socket } = require('node:net')
const connect = Socket.prototype.connect
const local = new Set(['localhost', '127.0.0.1', '::1', '::ffff:127.0.0.1'])

Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0]
  if ((first && typeof first === 'object' && first.path !== undefined) ||
      (typeof first === 'string' && !/^\d+$/.test(first))) {
    return connect.apply(this, args)
  }
  const host = (first && typeof first === 'object'
    ? first.host
    : typeof args[1] === 'string' ? args[1] : null) || 'localhost'
  if (!local.has(host.toLowerCase())) throw new Error('PR smoke blocked a non-loopback TCP connection')
  return connect.apply(this, args)
}
