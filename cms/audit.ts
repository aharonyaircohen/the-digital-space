import {pgTable, bigint, text, uuid, timestamp, jsonb} from 'drizzle-orm/pg-core'

// Register SQL-only evidence so local schema push cannot mistake it for debris.
// This table is deliberately absent from Payload collections and public APIs.
export const lifecycleAudit = pgTable('cms_lifecycle_audit', {
  id: bigint('id', {mode: 'number'}).primaryKey().generatedAlwaysAsIdentity(),
  actor: text('actor').notNull(), collection: text('collection').notNull(), recordId: text('record_id').notNull(),
  operation: text('operation').notNull(), operationId: uuid('operation_id').notNull().defaultRandom(),
  occurredAt: timestamp('occurred_at', {withTimezone: true}).notNull().defaultNow(),
  oldHash: text('old_hash'), newHash: text('new_hash').notNull(), oldState: jsonb('old_state'), newState: jsonb('new_state').notNull(),
})
