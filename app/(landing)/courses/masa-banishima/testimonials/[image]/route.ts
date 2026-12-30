import {readFile} from 'node:fs/promises'
import path from 'node:path'
import {shortLandingEnabled} from '../../_components/short-landing-gate.ts'

export const dynamic = 'force-dynamic'
const images = new Map([
  ['tali.jpg', 'image/jpeg'],
  ['pnina.png', 'image/png'],
  ['yardena.png', 'image/png'],
])

export async function GET(_request: Request, {params}: {params: Promise<{image: string}>}) {
  const {image} = await params
  const headers = {'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'}
  if (!shortLandingEnabled() || !images.has(image)) return new Response(null, {status: 404, headers})
  const bytes = await readFile(path.join(process.cwd(), 'content/masa-testimonials/images', image))
  return new Response(bytes, {headers: {...headers, 'Content-Type': images.get(image)!}})
}
