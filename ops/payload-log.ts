import { AsyncLocalStorage } from 'node:async_hooks'
import { requestId } from './log'

export const payloadRequestContext = new AsyncLocalStorage<string>()

export const payloadLogger = {
  options: {level: 'info', base: null},
  destination: {
    write(line: string) {
      // Third-party diagnostics may contain request or database details.
      const {level, time} = JSON.parse(line) as {level: number; time: number}
      const safe = JSON.stringify({level, time, event: 'payload_diagnostic',
        requestId: payloadRequestContext.getStore() ?? requestId(new Headers())})
      if (level >= 50) process.stderr.write(safe + '\n')
      else process.stdout.write(safe + '\n')
    },
  },
}
