import {pgTable, varchar, integer, bigserial, jsonb, text, timestamp} from 'drizzle-orm/pg-core'
import {readWaitlistSQL} from './sql-source.mjs'
import type {Pool} from '../database/transaction.ts'
export const waitlistInternalTables = {
  waitlist_rate_buckets:pgTable('waitlist_rate_buckets', {id:varchar().primaryKey(),count:integer().notNull().default(0),expiresAt:timestamp('expires_at',{withTimezone:true}).notNull()},()=>({})),
  waitlist_command_audit:pgTable('waitlist_command_audit', {id:bigserial({mode:'number'}).primaryKey(),courseId:integer('course_id'),actorId:integer('actor_id').notNull(),kind:text().notNull(),details:jsonb().notNull(),occurredAt:timestamp('occurred_at',{withTimezone:true}).notNull().defaultNow()},()=>({})),
}
export async function ensureLocalWaitlistSchema(pool: Pool) {await pool.query(await readWaitlistSQL())}
