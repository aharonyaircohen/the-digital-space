import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { PortalFrame } from '../../_components/portal-frame'
import { learnerPublicPreviewEnabled, previewCourse } from '../../_components/preview-config'
import { PublicCourseOverview } from '../../_components/public-course-preview'

export const metadata: Metadata = { robots: { index: false, follow: false } }

export default async function CoursePreview() {
  if (process.env.TDSPACE_LOCAL_PUBLIC_PREVIEW !== '1' || !learnerPublicPreviewEnabled((await headers()).get('host'))) notFound()
  return <PortalFrame wide publicPreview><PublicCourseOverview course={previewCourse} /></PortalFrame>
}
