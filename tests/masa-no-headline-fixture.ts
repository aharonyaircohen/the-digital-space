// Extend the existing fully isolated task114 real-page fixture without live IO.
import './masa-free-registration-fixture'
import {getPayload} from 'payload'
import config from '../payload.config'
import {drizzle} from 'drizzle-orm/node-postgres'
import {up} from '../migrations/20261229_210000_masa_waitlist_no_headline'
import type {MigrateUpArgs} from '@payloadcms/db-postgres'
const payload=await getPayload({config})
try {
  await up({db:drizzle(payload.db.pool)} as unknown as MigrateUpArgs)
  console.log('PASS Masa no-headline fixture migration applied')
} finally {await payload.destroy()}
