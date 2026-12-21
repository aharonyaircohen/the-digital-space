import {inlineParts} from './manual-system.ts'

// Aharon's real supplied demo image, copied byte-for-byte; never a product image.
export const manualDemoPhoto = {
  src: '/images/systems/manual-ro-vortex-hero-v3.jpg', width: 1024, height: 1024,
  alt: 'מערכת ההדגמה עם כד הזכוכית, המערבל המגנטי ושני בקבוקי המימן',
  caption: 'מערכת ההדגמה - כד הזכוכית, המערבל המגנטי ושני בקבוקי המימן.',
}

// Source links stay intact; only these three approved recordings get iframes.
const approvedVideos = new Map([
  ['https://youtube.com/shorts/Uey2f7YgNug', 'Uey2f7YgNug'],
  ['https://youtube.com/shorts/vUYeawp1gf8', 'vUYeawp1gf8'],
  ['https://youtube.com/shorts/y8I_OCgiWgg', 'y8I_OCgiWgg'],
])
export function demoVideoId(text: string): string | undefined {
  const parts = inlineParts(text)
  return parts.length === 1 && parts[0].href ? approvedVideos.get(parts[0].href) : undefined
}
