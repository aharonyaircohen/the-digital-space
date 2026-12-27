import {pgTable,serial,integer,varchar,uuid,timestamp} from 'drizzle-orm/pg-core'
import type {Pool} from '../database/transaction.ts'
import {readConversionSQL} from './sql-source.mjs'
const time=(name:string)=>timestamp(name,{withTimezone:true})
const timestamps=()=>({createdAt:time('created_at').notNull().defaultNow(),updatedAt:time('updated_at').notNull().defaultNow()})
export const conversionInternalTables={
 conversion_recipients:pgTable('conversion_recipients',{
  id:serial().primaryKey(),batchId:integer('batch_id').notNull(),invitationId:integer('invitation_id').notNull(),kind:varchar().notNull(),email:varchar().notNull(),status:varchar().notNull().default('pending'),attempts:integer().notNull().default(0),idempotencyKey:uuid('idempotency_key').notNull().defaultRandom(),providerId:varchar('provider_id'),reason:varchar(),...timestamps(),
 }),
 conversion_checkouts:pgTable('conversion_checkouts',{
  id:uuid().primaryKey().defaultRandom(),invitationId:integer('invitation_id'),offeringId:integer('offering_id').notNull(),openingRevision:integer('opening_revision').notNull(),learnerId:integer('learner_id').notNull(),requestId:uuid('request_id').notNull().unique(),payloadDigest:varchar('payload_digest').notNull(),status:varchar().notNull().default('pending'),providerReference:varchar('provider_reference').unique(),paymentId:integer('payment_id').unique(),enrollmentId:integer('enrollment_id').unique(),recoveryAt:time('recovery_at').notNull().defaultNow(),...timestamps(),
 }),
}
export async function ensureLocalConversionSchema(pool:Pool) {await pool.query(await readConversionSQL())}
