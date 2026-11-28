import { appEnvironment } from './environment'

if (appEnvironment() !== 'staging') throw new Error('pilot:seed requires APP_ENV=staging')

const { getPayload } = await import('payload')
const { default: config } = await import('../payload.config')
const { seedPilotFixture } = await import('./pilot-fixture')
const payload = await getPayload({config, disableOnInit:true})
try {
  console.log(JSON.stringify(await seedPilotFixture(payload)))
} finally {
  await payload.destroy()
}
