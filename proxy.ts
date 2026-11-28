import { NextResponse } from 'next/server'
import { appEnvironment } from './staging/environment'

// Reject these URLs before an App Router layout can start streaming a 200.
export function proxy() {
  if (appEnvironment() === 'production') return new NextResponse(null, { status: 404 })
  return NextResponse.next()
}

export const config = {
  matcher: ['/admin/create-first-user', '/courses/dmama-haya', '/learn/preview/:path*'],
}
