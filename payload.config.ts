      Object.assign(schema.tables, offeringInternalTables)
      // Preserve server-only payment evidence across local schema-push restarts.
      extendTable({table: schema.tables.payments, columns: {
        policyHistoryId: bigint('policy_history_id', {mode: 'number'}).references(() => schema.tables.offering_policy_history.id, {onDelete: 'restrict'}),
        checkoutIntentId: uuid('checkout_intent_id').references(() => schema.tables.checkout_intents.id, {onDelete: 'restrict'}),
      }})
      // A referenced policy key is a unique constraint, not a standalone index.
      // Drizzle's introspector treats FK-backed indexes as constraint-generated.
      extendTable({table: schema.tables.offering_policies, extraConfig: table => ({policyKey: unique('offering_policies_key_key').on(table.key)})})
