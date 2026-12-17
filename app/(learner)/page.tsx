import {readLearnerAuth} from './_components/learner-data'
import {isSignedInLearner} from '../../site/learning-area'
import {ContentPage} from '../../site/renderer'
import {pageMetadata} from '../../site/seo'
export const dynamic = 'force-dynamic'
export const generateMetadata = () => pageMetadata('/')
export default async function Home({searchParams}: {searchParams: Promise<{sent?: string; error?: string}>}) {
  const {user} = await readLearnerAuth()
  return <ContentPage path="/" search={await searchParams} signedIn={isSignedInLearner(user)}/>
}
