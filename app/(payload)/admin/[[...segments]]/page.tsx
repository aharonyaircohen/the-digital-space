import type { Metadata } from 'next'
import config from '@payload-config'
import { generatePageMetadata, RootPage } from '@payloadcms/next/views'
import { importMap } from '../importMap'
import { notFound } from 'next/navigation'
import { renderBootstrapAllowed } from '../../../../staging/environment'
type Args = {params: Promise<{segments: string[]}>, searchParams: Promise<Record<string, string | string[]>>}
export const generateMetadata = ({params, searchParams}: Args): Promise<Metadata> =>
  generatePageMetadata({config, params, searchParams})
export default async function Page({params, searchParams}: Args) {
  if (!renderBootstrapAllowed((await params).segments)) notFound()
  return RootPage({config, params, searchParams, importMap})
}
