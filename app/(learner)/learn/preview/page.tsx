import { privatePreviewCourse } from '../../_components/preview-config'
import { PublicHome } from '../../_components/public-course-preview'

import { requirePrivatePreview } from '../../_components/private-preview-access'

export default async function PrivatePreviewHome() {
  await requirePrivatePreview()
  return <PublicHome course={privatePreviewCourse} />
}
