// Run with: payload run deployment/run-guillemets-emphasis.ts
// Dry-run is default. Apply additionally requires GUILLEMETS_APPLY_CONFIRM=tasks-102.
import {getPayload} from 'payload'
import config from '@payload-config'
import {guardEnvironment, migrateGuillemetsEmphasis} from './migrate-guillemets-emphasis.ts'
const apply = process.env.GUILLEMETS_MODE === 'apply'
if (process.env.GUILLEMETS_MODE && !['apply', 'dry-run'].includes(process.env.GUILLEMETS_MODE)) throw Error('GUILLEMETS_MODE_INVALID')
guardEnvironment({apply})
const payload = await getPayload({config})
try {await migrateGuillemetsEmphasis(payload.db.pool, {apply})} finally {await payload.destroy()}
