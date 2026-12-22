import Link from 'next/link'
import type { Metadata } from 'next'
import config from '@payload-config'
import { generatePageMetadata, RootPage } from '@payloadcms/next/views'
import { importMap } from '../importMap'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { getPayload } from 'payload'
import { appEnvironment, publicBootstrapAllowed } from '../../../../staging/environment'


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
      return <main className="admin-unauthorized" lang="en" dir="ltr"><h1>Administrator access required</h1><p><Link href="/learn">Return to learning</Link></p>
        </main>
    }
  }
  // These native views can render retained multilingual content outside field components.
  // Keep them out of this English-only release; never rewrite or delete their stored data.
  const excluded=segments?.includes('versions')||segments?.at(-1)==='create'
    ||(segments?.[0]==='collections'&&['media','site-article-media'].includes(segments[1]))
    ||(segments?.[0]==='collections'&&segments.length>2&&!['courses','users'].includes(segments[1]))
    ||(segments?.length===1&&['students','unpaid-consents','email-preview'].includes(segments[0]))
  if(excluded)return <main lang="en" dir="ltr"><h1>Content workflow unavailable</h1>
    <p>This workflow contains multilingual content and is unavailable in this English-only Admin release. Stored content is preserved.</p>
    <p><Link href="/admin">Return to Admin</Link></p></main>
  return RootPage({config, params, searchParams, importMap})
}
