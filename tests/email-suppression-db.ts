import {getPayload} from 'payload'
import config from '../payload.config'
import {assertConfirmationProofEnvironment,enrollmentConfirmationDbProof} from './enrollment-confirmation-db-proof.ts'
// Shared proof retains before/after-claim suppression, single-connection contention and retry identity.
assertConfirmationProofEnvironment()
const payload=await getPayload({config})
try {await enrollmentConfirmationDbProof(payload)} finally {await payload.destroy()}
