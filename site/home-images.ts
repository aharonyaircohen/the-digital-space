// Keep the first use of each approved photo; later cards become text-led.
// Compare paths rather than crop/size queries so variants cannot repeat a photo.
export function uniqueHomeImages(seen = new Set<string>()) {
  return <T extends {image?: string | null; imageAlt?: string | null; imageCredit?: string | null}>(entry: T): T => {
    if (!entry.image) return entry
    const key = entry.image.split(/[?#]/)[0]
    if (seen.has(key)) return {...entry, image: null, imageAlt: null, imageCredit: null}
    seen.add(key)
    return entry
  }
}
