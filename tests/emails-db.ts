import {getPayload} from 'payload'
import config from '../payload.config'
import {assertConfirmationProofEnvironment,enrollmentConfirmationDbProof} from './enrollment-confirmation-db-proof.ts'
// Historical entrypoint retained; all delivery/race cases now exercise the allowed confirmation.
assertConfirmationProofEnvironment()
const payload=await getPayload({config})
try {await enrollmentConfirmationDbProof(payload)} finally {await payload.destroy()}
