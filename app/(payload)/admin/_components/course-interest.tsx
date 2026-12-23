'use client'

import { useAuth } from '@payloadcms/ui'

export function CourseInterestExportLink() {
  const {user} = useAuth()
  if (!(user?.role === 'admin' && !user.disabled)) return null
  return <p>
    {/* CSV download, not an app page */}{/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
    <a href="/admin/api/course-interest-export">Export course interest to CSV</a>
  </p>
}
