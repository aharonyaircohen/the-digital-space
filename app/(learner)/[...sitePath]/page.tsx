import {notFound} from 'next/navigation'
import {ContentPage} from '../../../site/renderer'
import {pageMetadata} from '../../../site/seo'
import {validPagePath} from '../../../site/validation'
export const dynamic = 'force-dynamic'
type Props = {params: Promise<{sitePath: string[]}>; searchParams: Promise<{sent?: string; error?: string}>}
export async function generateMetadata({params}: Props) {
  return pageMetadata('/' + (await params).sitePath.join('/'))
}
export default async function Page({params, searchParams}: Props) {
  const path = '/' + (await params).sitePath.join('/')
  if (validPagePath(path) !== true) notFound()
  return <ContentPage path={path} search={await searchParams}/>
}
