import type { Metadata } from 'next'
import config from '@payload-config'
import { generatePageMetadata, RootPage } from '@payloadcms/next/views'
import { importMap } from '../importMap'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { getPayload } from 'payload'
import { renderBootstrapAllowed } from '../../../../staging/environment'
import { googleAdminPilot, googleAdminStrategyName } from '../../../../auth/google-admin-config'
import { GoogleButton } from '../../../(learner)/_components/google-button'
import { LogoutButton } from '../../../(learner)/_components/session-actions'
import { SurveyPilotAdminReport } from '../../../../staging/survey-pilot-admin-report'
import { GoogleAdminLogout } from '../_components/admin-logout'

type Args = {params: Promise<{segments: string[]}>, searchParams: Promise<Record<string, string | string[]>>}
export const generateMetadata = ({params, searchParams}: Args): Promise<Metadata> =>
  generatePageMetadata({config, params, searchParams})

export default async function Page({params, searchParams}: Args) {
  const {segments} = await params
  if (!renderBootstrapAllowed(segments)) notFound()
  const route = segments?.length === 1 ? segments[0] : ''
  if (route === 'login' || route === 'unauthorized' || route === 'logout') {
    const {user} = await (await getPayload({config})).auth({headers: await headers()})
    const pilot = googleAdminPilot()
    if (route === 'logout' && user?.role === 'admin' && '_strategy' in user && user._strategy === googleAdminStrategyName) {
      return <main lang="he" dir="rtl"><h1>יציאה מניהול</h1><p>היציאה מניהול לא מנתקת אותך מאזור הלימוד.</p>
        <GoogleAdminLogout /><p><a href="/learn">מעבר לאזור הלימוד</a></p></main>
    }
    if (route === 'login' && pilot && user?.role !== 'admin') {
      const notice=(await searchParams).notice
      return <main lang="he" dir="rtl"><h1>כניסה לניהול</h1>
        {notice === 'owner_denied' && <p role="alert">לחשבון Google שנבחר אין גישה לניהול.</p>}
        <GoogleButton clientID={pilot.clientID} next="/learn" loginURI={pilot.origin+'/admin/auth/google/callback'}
          attemptPath="/admin/auth/google/attempt" />
        <p><a href="/learn">חזרה לאזור הלימוד</a></p></main>
    }
    if (user?.role === 'learner') {
      return <main lang="he" dir="rtl"><h1>אין לך הרשאת ניהול</h1><p><a href="/learn">חזרה לאזור הלימוד</a></p>
        {pilot && route!=='login' && <p><a href="/admin/login">כניסה לניהול עם Google</a></p>}
        <LogoutButton /></main>
    }
  }
  const cms = await RootPage({config, params, searchParams, importMap})
  if (segments?.length) return cms
  return <>{cms}<SurveyPilotAdminReport /></>
}
