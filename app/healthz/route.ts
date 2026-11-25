// Reached only after the Render start script migrated and bootstrapped successfully.
export function GET() {
  return new Response('ok', { headers: { 'Cache-Control': 'no-store' } })
}
