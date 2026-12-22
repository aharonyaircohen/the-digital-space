import {getPayload} from 'payload'
import config from '../payload.config'
if (process.env.APP_ENV!=='local'||new URL(process.env.DATABASE_URL!).hostname!=='127.0.0.1'||new URL(process.env.DATABASE_URL!).port!=='55481'||process.env.EMAIL_SENDING_ENABLED!=='false') throw new Error('Disposable reconciliation fixture required')
const payload=await getPayload({config})
console.log('PASS reconciliation disposable schema bootstrap')
await payload.destroy()
