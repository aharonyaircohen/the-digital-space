import Link from 'next/link'
import type { Metadata } from 'next'
import config from '@payload-config'
import { generatePageMetadata, RootPage } from '@payloadcms/next/views'
import { importMap } from '../importMap'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { getPayload } from 'payload'
import { appEnvironment, publicBootstrapAllowed } from '../../../../staging/environment'
import { AdminLogoutButton } from '../_components/admin-logout'

type Args = {params: Promise<{segments: string[]}>, searchParams: Promise<Record<string, string | string[]>>}
export const generateMetadata = ({params, searchParams}: Args): Promise<Metadata> =>
  generatePageMetadata({config, params, searchParams})

export default async function Page({params, searchParams}: Args) {
  const {segments} = await params
  if (!publicBootstrapAllowed(segments)) notFound()
  if (appEnvironment() === 'production' && segments?.some(segment => ['forgot-password', 'reset-password'].includes(segment))) {
    const {user} = await (await getPayload({config})).auth({headers: await headers()})
    if (user && user.role !== 'admin') notFound()
  }
  const route = segments?.length === 1 ? segments[0] : ''
  if (route === 'login' || route === 'unauthorized' || route === 'logout') {
    const {user} = await (await getPayload({config})).auth({headers: await headers()})
    if (user?.role === 'learner') {
      return <main className="admin-unauthorized" lang="en" dir="ltr"><h1>Administrator access required</h1><p><Link href="/learn">Back to learning</Link></p>
        <AdminLogoutButton /></main>
    }
  }
  return RootPage({config, params, searchParams, importMap})
}
