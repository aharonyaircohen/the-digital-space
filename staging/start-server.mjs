import {spawn} from 'node:child_process'
import {gateIntent} from './gate/config.ts'

// Keep the normal Next CLI unchanged outside the named preview deployment.
if (gateIntent()) {
  const {startGatedServer} = await import('./gate/server.mjs')
  await startGatedServer(process.argv.slice(2))
} else {
  const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', ...process.argv.slice(2)], {stdio: 'inherit'})
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
  child.on('error', () => { process.exitCode = 1 })
  child.on('exit', code => { process.exitCode = code ?? 1 })
}
