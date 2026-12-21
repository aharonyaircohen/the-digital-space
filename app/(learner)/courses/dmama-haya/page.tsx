import {metadataForContent} from '../../../../site/seo'
import { localPreviewEnabled } from '../../../../staging/environment'
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { PortalFrame } from '../../_components/portal-frame'
import { learnerPublicPreviewEnabled, previewCourse } from '../../_components/preview-config'
import { PublicCourseOverview } from '../../_components/public-course-preview'

export const metadata: Metadata = metadataForContent({path: '/courses/dmama-haya', title: previewCourse.title, description: previewCourse.description, robots: {index: false, follow: false}})

export default async function CoursePreview() {
  if (!localPreviewEnabled() || !learnerPublicPreviewEnabled((await headers()).get('host'))) notFound()
  return <PortalFrame wide publicPreview><PublicCourseOverview course={previewCourse} /></PortalFrame>
}
