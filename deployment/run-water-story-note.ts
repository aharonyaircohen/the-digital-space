// Explicit operator runner; dry-run is default. Never part of automatic boot.
import {getPayload} from 'payload'
import config from '@payload-config'
import {guardWaterNoteMigration, migrateWaterStoryNote} from './migrate-water-story-note.ts'
if (process.env.WATER_NOTE_MODE && !['dry-run', 'apply'].includes(process.env.WATER_NOTE_MODE)) throw Error('WATER_NOTE_MODE_INVALID')
const apply = process.env.WATER_NOTE_MODE === 'apply'
guardWaterNoteMigration({apply})
const payload = await getPayload({config})
try {console.log(JSON.stringify(await migrateWaterStoryNote(payload.db.pool, {apply})))} finally {await payload.destroy()}
