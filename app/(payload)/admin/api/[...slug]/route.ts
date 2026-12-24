import {payloadRest} from '../../../../../auth/payload-rest'
import {adminAuthResponse} from '../../../../../admin/auth-response'
const handlers = payloadRest()
export const GET = adminAuthResponse(handlers.GET)
export const POST = adminAuthResponse(handlers.POST)
export const DELETE = adminAuthResponse(handlers.DELETE)
export const OPTIONS = adminAuthResponse(handlers.OPTIONS)
export const PATCH = adminAuthResponse(handlers.PATCH)
export const PUT = adminAuthResponse(handlers.PUT)
