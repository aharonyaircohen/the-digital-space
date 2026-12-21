import {inlineParts} from './manual-system.ts'

// Aharon's real supplied demo image, copied byte-for-byte; never a product image.
export const manualDemoPhoto = {
  src: '/images/systems/manual-ro-vortex-hero.jpg', width: 720, height: 1280,
  alt: 'מערכת ההדגמה עם כד הזכוכית, המערבל המגנטי ושני בקבוקי המימן',
  caption: 'מערכת ההדגמה - כד הזכוכית, המערבל המגנטי ושני בקבוקי המימן.',
}

// Source links stay intact; only these three approved recordings get iframes.
const approvedVideos = new Map([
  ['https://youtube.com/shorts/L5xYIPsKDGw', 'L5xYIPsKDGw'],
  ['https://youtube.com/shorts/cb5HRGZWSJM', 'cb5HRGZWSJM'],
  ['https://youtube.com/shorts/ZKe_Eb0SidI', 'ZKe_Eb0SidI'],
])
export function demoVideoId(text: string): string | undefined {
  const parts = inlineParts(text)
  return parts.length === 1 && parts[0].href ? approvedVideos.get(parts[0].href) : undefined
}
