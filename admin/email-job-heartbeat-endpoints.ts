import {APIError, type Endpoint} from 'payload'
import {readJobHeartbeat} from '../emails/job-heartbeat'

const privateHeaders = {'Cache-Control': 'no-store'}
const noAccess = () => new APIError('אין הרשאה לפעולה זו.', 403, null, true)

const heartbeat: Endpoint['handler'] = async req => {
  if (req.user?.role !== 'admin' || req.user.disabled) throw noAccess()
  const lastRun = await readJobHeartbeat(req.payload.db.pool)
  return Response.json({lastRun}, {headers: privateHeaders})
}

export const emailJobHeartbeatEndpoints: Endpoint[] = [
  {path: '/email-job-heartbeat', method: 'get', handler: heartbeat},
]
