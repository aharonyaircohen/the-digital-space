import {spawn} from 'node:child_process'
import {stagingRuntimeEnvironment} from './staging-conversion-runtime.mjs'
try {
  const env = await stagingRuntimeEnvironment()
  const [command,...args] = process.argv.slice(2)
  if (!command) throw new Error('Missing child command')
  const child = spawn(command,args,{env,stdio:'inherit'})
  for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>child.kill(signal))
  child.on('error',()=>{process.exitCode=1})
  child.on('exit',code=>{process.exitCode=code??1})
} catch {
  console.error('[staging-runtime] bootstrap refused or unavailable; no listener started')
  process.exitCode=1
}
