/** Curated local course-brand tokens. No ACL, lookup, or route decisions. */
export type CourseBrandPreset = 'platform-neutral' | 'deep-green-ripple' | 'indigo-lines'
export type CourseBrand = Readonly<{
  preset: CourseBrandPreset
  palette: 'neutral' | 'deep-green-mint' | 'muted-indigo'
  mark: 'platform' | 'ripple' | 'linework'
  cover: 'none' | 'horizon-ripple' | 'abstract-geometry'
}>
type SyntheticBrandFixture = Readonly<{
  kind: 'synthetic-course-presentation'
  preset: 'deep-green-ripple' | 'indigo-lines'
}>

const neutral: CourseBrand = Object.freeze({
  preset: 'platform-neutral', palette: 'neutral', mark: 'platform', cover: 'none',
})
const ripple: CourseBrand = Object.freeze({
  preset: 'deep-green-ripple', palette: 'deep-green-mint', mark: 'ripple', cover: 'horizon-ripple',
})
const lines: CourseBrand = Object.freeze({
  preset: 'indigo-lines', palette: 'muted-indigo', mark: 'linework', cover: 'abstract-geometry',
})

/** Resolve only a course-owned setting after entitlement; anything else falls back. */
export function courseBrandForPreset(preset: unknown): CourseBrand {
  switch (preset) {
    case 'deep-green-ripple': return ripple
    case 'indigo-lines': return lines
    default: return neutral
  }
}

/** Fixture only; route callers use the already-authorized course's stored preset. */
export function courseBrandForSyntheticFixture(fixture?: SyntheticBrandFixture | null): CourseBrand {
  return fixture?.kind === 'synthetic-course-presentation' ? courseBrandForPreset(fixture.preset) : neutral
}
