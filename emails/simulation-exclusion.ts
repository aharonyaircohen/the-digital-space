// Durable checkout provenance, independent of PAYMENT_SIMULATION_ENABLED and testUser.
// Expressions are static, internal SQL fragments; never interpolate request input.
export const noSimulationEnrollmentSql = (course = 'e.course_id', user = 'e.user_id') =>
  `NOT EXISTS (SELECT 1 FROM payment_simulation_checkouts sim JOIN checkout_intents si ON si.id=sim.id
    WHERE si.course_id=${course} AND sim.learner_id=${user})`
export const noSimulationRecipientSql = (course = 'e.course_id', email = 'e.email_normalized', entry = 'e.id') =>
  `NOT EXISTS (SELECT 1 FROM payment_simulation_checkouts sim JOIN checkout_intents si ON si.id=sim.id
    JOIN users su ON su.id=sim.learner_id
    WHERE si.course_id=${course} AND (sim.entry_id=${entry}
      OR normalize_email_address(si.login_email)=normalize_email_address(${email})
      OR normalize_email_address(su.email)=normalize_email_address(${email})))`
