import { privatePreviewCourse } from '../../../_components/preview-config'
import { PublicCourseOverview } from '../../../_components/public-course-preview'

import { requirePrivatePreview } from '../../../_components/private-preview-access'

export default async function PrivatePreviewOverview() {
  await requirePrivatePreview()
  return <PublicCourseOverview course={privatePreviewCourse} continueLabel="לקורסים שלי" />
}
