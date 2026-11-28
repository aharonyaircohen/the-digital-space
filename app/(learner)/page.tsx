import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { PortalFrame } from './_components/portal-frame'
import { learnerPublicPreviewEnabled, previewCourse } from './_components/preview-config'
import { PublicHome } from './_components/public-course-preview'

export default async function Home() {
  if (process.env.TDSPACE_LOCAL_PUBLIC_PREVIEW !== '1' || !learnerPublicPreviewEnabled((await headers()).get('host'))) redirect('/learn')
  return <PortalFrame wide publicPreview><PublicHome course={previewCourse} /></PortalFrame>
}
