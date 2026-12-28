import {headers} from 'next/headers'
import {notFound, redirect} from 'next/navigation'
import {getPayload} from 'payload'
import config from '@payload-config'
import {googleConfig} from '../../../../../auth/google-config.ts'
import {store} from '../../../../../auth/google-store.ts'
import {googleSessionCookie, requestCookie} from '../../../../../auth/google-tokens.ts'
import {authCopy, loginNotice} from '../../../../(learner)/_components/auth-notices.ts'
import {chronicDehydrationEntry, chronicDehydrationOpenEnabled, chronicDehydrationSlug} from '../../../../../courses/chronic-dehydration-policy.ts'
import {chronicDehydrationNotice, chronicDehydrationNoticeTitle} from '../../../../../courses/chronic-dehydration-notice.ts'
import {chronicDehydrationCopy as copy} from '../../../../../site/chronic-dehydration-draft-copy.ts'
import {landingAsset} from '../../../../../landing/site.ts'
export const dynamic = 'force-dynamic'
export const metadata = {robots: {index: false, follow: false}}
export default async function FreeCourseEntry({searchParams}: {searchParams: Promise<{notice?: string}>}) {
  if (!chronicDehydrationOpenEnabled()) notFound()
  const payload = await getPayload({config})
  const sessions = store(payload)
  const cookie = requestCookie({headers: await headers()}, googleSessionCookie)
  const userId = cookie ? await sessions.userID(cookie, false) : null
  const {rows} = await payload.db.pool.query(`SELECT id FROM courses WHERE slug=$1
    AND state='published' AND archived_at IS NULL`, [chronicDehydrationSlug])
  const course = rows[0]
  if (userId && course && await sessions.canReadCourse(userId, course.id)) redirect('/learn/' + course.id)
  const revoked = userId && course && (await payload.db.pool.query(
    'SELECT 1 FROM enrollments WHERE user_id=$1 AND course_id=$2 AND revoked_at IS NOT NULL', [userId, course.id])).rows.length > 0
  const ready = !!googleConfig() && !!course
  const notice = revoked ? authCopy.noAccessTitle : loginNotice((await searchParams).notice)
  return <><link rel="stylesheet" href={landingAsset('design.css')}/><link rel="stylesheet" href={landingAsset('consent.css')}/>
    <main id="learner-main" className="consent-main" dir="rtl"><section className="consent-card frame free-course-entry">
      <h1>{copy['entry.title']}</h1><p>{copy['entry.body']}</p>
      <section className="free-course-notice" aria-labelledby="free-course-notice-title">
        <h2 id="free-course-notice-title">{chronicDehydrationNoticeTitle}</h2>
        {chronicDehydrationNotice.map(text => <p key={text}>{text}</p>)}
      </section>
      {notice && <p role="status">{notice}</p>}
      {!ready && <p>{authCopy.googleUnavailable}</p>}
      {ready && !revoked && <form method="post" action={userId ? chronicDehydrationEntry + '/submit'
        : '/auth/google/attempt?next=' + encodeURIComponent(chronicDehydrationEntry)}>
        <button className="button primary" type="submit">{copy['entry.button']}</button>
      </form>}
    </section></main></>
}
