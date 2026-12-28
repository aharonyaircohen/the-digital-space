import {getPayload} from 'payload'
import config from '@payload-config'
import {submitFreeEnrollment} from '../../../../../../courses/free-enrollment.ts'
export const dynamic = 'force-dynamic'
export function POST(request: Request) {
  return submitFreeEnrollment(request, () => getPayload({config}))
}
