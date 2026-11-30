import {APIError, type Endpoint} from 'payload'
import {loadCourseOverview, parseCourseOverviewId} from './course-overview'

const privateHeaders = {'Cache-Control': 'no-store'}
const noAccess = () => new APIError('אין הרשאה לפעולה זו.', 403, null, true)
const bad = () => new APIError('בקשת סקירת הקורס אינה תקינה.', 400, null, true)

const overview: Endpoint['handler'] = async req => {
  if (req.user?.role !== 'admin' || req.user.disabled) throw noAccess()
  const raw = new URL(req.url!).searchParams.get('course')
  const courseId = parseCourseOverviewId(raw)
  if (courseId === null) throw bad()
  return Response.json(await loadCourseOverview(req.payload.db.pool, courseId), {headers: privateHeaders})
}

export const courseOverviewEndpoints: Endpoint[] = [
  {path: '/course-overview', method: 'get', handler: overview},
]
