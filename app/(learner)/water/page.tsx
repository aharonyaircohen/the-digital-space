import {ContentPage} from '../../../site/renderer'
import {pageMetadata} from '../../../site/seo'
export const dynamic = 'force-dynamic'
export const generateMetadata = () => pageMetadata('/water')
export default async function Water({searchParams}: {searchParams: Promise<{sent?: string; error?: string}>}) {
  return <ContentPage path="/water" search={await searchParams}/>
}
