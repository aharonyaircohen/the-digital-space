import { appEnvironment } from '../../staging/environment'

// Reached only after the Render start script migrated and bootstrapped successfully.
export function GET() {
  if (appEnvironment() === 'production') return new Response(null, { status: 404 })
  return new Response('ok', { headers: { 'Cache-Control': 'no-store' } })
}
