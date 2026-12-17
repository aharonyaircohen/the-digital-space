import {ContentPage} from '../../../site/renderer'
import {pageMetadata} from '../../../site/seo'

export const dynamic = 'force-dynamic'
export async function generateMetadata() { return pageMetadata('/systems') }

export default async function Page() {
  return <ContentPage path="/systems"/>
}
