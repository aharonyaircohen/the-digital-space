import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { learnerSession } from './learner-data'
import { learnerPrivatePreviewEnabled } from './preview-config'

// Validate at each page before rendering any data, not only at the layout
// (which App Router can retain across navigations).
export const requirePrivatePreview = cache(async () => {
  if (!learnerPrivatePreviewEnabled((await headers()).get('host'))) notFound()
  await learnerSession()
})
