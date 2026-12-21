import {getPayload} from 'payload'
import config from '../payload.config'
const payload=await getPayload({config})
console.log('PASS disposable local schema bootstrap')
await payload.destroy()
