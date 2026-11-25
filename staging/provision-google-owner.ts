import {getPayload, type SanitizedConfig} from 'payload'
import {googleOwnerProvisionSource, provisionGoogleOwner} from '../auth/google-owner-binding'

async function main() {
  const source = googleOwnerProvisionSource()
  if (!source) throw new Error('Denied')
  const {default: expectedConfig} = await import('../payload.config')
  const logger = {destination:{write(){}},options:{level:'silent'}} as unknown as SanitizedConfig['logger']
  const payload = await getPayload({config:{...await expectedConfig,logger},disableOnInit:true})
  try {
    const outcome=await provisionGoogleOwner(payload,source)
    console.info(JSON.stringify({event:'google_owner_admin_provision', outcome:outcome.status, principalID:outcome.principalID}))
  } finally {
    const pool=payload.db.pool
    await payload.destroy()
    await pool.end()
  }
}
main().catch(()=>{
  console.error(JSON.stringify({event:'google_owner_admin_provision', outcome:'refused'}))
  process.exitCode=1
})
