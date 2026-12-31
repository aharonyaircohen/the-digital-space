import {approvedManifestConstraintSQL} from './approved-manifest-constraints.ts'
import {pgTable, integer, bigint, bigserial, jsonb, text, timestamp, uuid} from 'drizzle-orm/pg-core'

import {readOfferingSQL,readApprovedManifestSQL,readGrowMakeSchema,readPartialCouponsSQL} from './sql-source.mjs'
import type {Pool} from '../database/transaction.ts'
const time = (name:string) => timestamp(name,{withTimezone:true})
export const offeringInternalTables = {
 offering_approved_manifests:pgTable('offering_approved_manifests',{
  id:uuid().primaryKey().defaultRandom(),courseId:integer('course_id').notNull().unique(),manifest:jsonb().notNull(),approvedAt:time('approved_at').notNull().defaultNow(),
 },()=>({})),
 offering_migration_journal:pgTable('offering_migration_journal',{
  courseId:integer('course_id').primaryKey(),originalCourse:jsonb('original_course').notNull(),prices:jsonb().notNull(),hashes:jsonb().notNull(),
  originalEffectiveConfig:jsonb('original_effective_config'),reconciliation:jsonb(),recordedAt:time('recorded_at').notNull().defaultNow(),
 }),
 offering_policy_history:pgTable('offering_policy_history',{
  id:bigserial({mode:'number'}).primaryKey(),courseId:integer('course_id').notNull(),revision:bigint({mode:'number'}).notNull(),effectiveAt:time('effective_at').notNull().defaultNow(),
  policy:text().notNull(),expectedPriceMinor:bigint('expected_price_minor',{mode:'number'}),expectedPageId:text('expected_page_id'),consentRevision:text('consent_revision'),screeningPolicy:text('screening_policy'),
 }),
 checkout_intents:pgTable('checkout_intents',{
  id:uuid().primaryKey().defaultRandom(),courseId:integer('course_id').notNull(),commercialRevision:bigint('commercial_revision',{mode:'number'}).notNull(),priceMinor:bigint('price_minor',{mode:'number'}).notNull(),
  currency:text().notNull(),expectedPageId:text('expected_page_id'),consentId:integer('consent_id').notNull(),consentRevision:text('consent_revision').notNull(),consentSnapshot:jsonb('consent_snapshot').notNull(),screeningId:integer('screening_id'),screeningPolicy:text('screening_policy'),loginEmail:text('login_email').notNull(),createdAt:time('created_at').notNull().defaultNow(),expiresAt:time('expires_at').notNull(),status:text().notNull().default('created'),paymentId:integer('payment_id').unique(),
  expectedAmountMinor:bigint('expected_amount_minor',{mode:'number'}),couponId:integer('coupon_id'),couponCode:text('coupon_code'),
  learnerId:integer('learner_id'),provider:text(),environment:text(),growMakeReference:text('grow_make_reference'),notifySecretHash:text('notify_secret_hash'),growMakeIdempotencyKey:text('grow_make_idempotency_key'),
 }),
 grow_make_link_bindings:pgTable('grow_make_link_bindings',{
  intentId:uuid('intent_id').primaryKey(),reference:text().notNull(),environment:text().notNull(),paymentUrl:text('payment_url').notNull(),
  paymentLinkProcessId:text('payment_link_process_id').notNull(),paymentLinkProcessTokenHash:text('payment_link_process_token_hash').notNull(),
  createdAt:time('created_at').notNull().defaultNow(),
 }),
 offering_attempts:pgTable('offering_attempts',{
  id:bigserial({mode:'number'}).primaryKey(),ipHash:text('ip_hash').notNull(),emailHash:text('email_hash').notNull(),createdAt:time('created_at').notNull().defaultNow(),
 }),
}
export async function ensureLocalOfferingSchema(pool:Pool) {
 // schema.sql is idempotent and only snapshots previously unseen courses. Do not
 // replay expansion snapshots on restart: new courses have no legacy authorities.
 const source=await readOfferingSQL()
 const {rows:[row]}=await pool.query("SELECT to_regprocedure('offering_guard_course()') IS NOT NULL AS installed")
 await pool.query(row.installed ? source.slice(source.indexOf('-- Schema-push may')) : source)
 await pool.query(await readApprovedManifestSQL())
 await installApprovedManifestChecks(pool)
 await ensureGrowMakeSchema(pool)
}

export async function ensureGrowMakeSchema(pool:Pool) {
 await pool.query(await readGrowMakeSchema())
 await pool.query(await readPartialCouponsSQL())
}

export async function installApprovedManifestChecks(pool:Pick<Pool,'query'>) {
 await pool.query(approvedManifestConstraintSQL)
}
