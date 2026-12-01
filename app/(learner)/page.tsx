import { localPreviewEnabled } from '../../staging/environment'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { PortalFrame } from './_components/portal-frame'
import { learnerPublicPreviewEnabled, previewCourse } from './_components/preview-config'
import { PublicHome } from './_components/public-course-preview'
import { readLearnerAuth } from './_components/learner-data'
import { coursePageHref } from './_components/auth-notices'

export default async function Home() {
  const { user } = await readLearnerAuth()
  if (!user) {
    if (localPreviewEnabled() && learnerPublicPreviewEnabled((await headers()).get('host'))) {
      return <PortalFrame wide publicPreview><PublicHome course={previewCourse} /></PortalFrame>
    }
    redirect(coursePageHref)
  }
  redirect('/learn')
}
