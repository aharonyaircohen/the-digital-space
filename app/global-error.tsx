'use client'

import { useEffect } from 'react'
import { captureException } from '@sentry/nextjs'

export default function GlobalError({error, reset}: {error: Error; reset: () => void}) {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_SENTRY_DSN) captureException(error, {tags: {category: 'request'}})
  }, [error])

  return <html lang="he" dir="rtl"><body>
    <main>
      <h1>לא הצלחנו לטעון את הדף</h1>
      <button type="button" onClick={reset}>לנסות שוב</button>
    </main>
  </body></html>
}
