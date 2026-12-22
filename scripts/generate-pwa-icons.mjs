import {readFile, mkdir} from 'node:fs/promises'
import sharp from 'sharp'

const artwork = await readFile(new URL('../app/icon.svg', import.meta.url), 'utf8')
await mkdir(new URL('../public/icons/', import.meta.url), {recursive: true})
for (const size of [192, 512]) {
  await sharp(Buffer.from(artwork), {density: size * 72 / 64}).resize(size, size).png().toFile(new URL(`../public/icons/pwa-${size}.png`, import.meta.url).pathname)
  // Original geometry and strokes, scaled into a 64% centered square. Even
  // the extremities of the wave fit inside the mandated 40% safe circle.
  const wave = artwork.slice(artwork.indexOf('<g'), artwork.lastIndexOf('</svg>'))
  const maskable = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64"><rect width="64" height="64" fill="#090c1c"/><g transform="translate(11.52 11.52) scale(.64)">${wave}</g></svg>`
  await sharp(Buffer.from(maskable)).removeAlpha().png().toFile(new URL(`../public/icons/pwa-maskable-${size}.png`, import.meta.url).pathname)
}
await sharp(Buffer.from(artwork), {density: 216}).resize(180, 180).flatten({background: '#090c1c'}).png().toFile(new URL('../public/apple-touch-icon.png', import.meta.url).pathname)
