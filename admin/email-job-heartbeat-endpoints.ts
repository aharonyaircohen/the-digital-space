import {APIError, type Endpoint} from 'payload'
import {readJobHeartbeat} from '../emails/job-heartbeat.ts'

const privateHeaders = {'Cache-Control': 'no-store'}
const noAccess = () => new APIError('You do not have permission to perform this action.', 403, null, true)

export function requireEmailJobHeartbeatAdmin(user: {role?: string; disabled?: boolean} | null): void {
  if (user?.role !== 'admin' || user.disabled) throw noAccess()
}

const heartbeat: Endpoint['handler'] = async req => {
  requireEmailJobHeartbeatAdmin(req.user)
  const lastRun = await readJobHeartbeat(req.payload.db.pool)
  return Response.json({lastRun}, {headers: privateHeaders})
}

export const emailJobHeartbeatEndpoints: Endpoint[] = [
  {path: '/email-job-heartbeat', method: 'get', handler: heartbeat},
]
