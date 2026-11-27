/** Unwired presentation tokens for #51; no lookup, persistence or route decisions. */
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

/** Supply only explicit fixture settings, not a Payload record or request value.
 * Renderers must map these enums to local reviewed assets, never interpolate styles or URLs.
 */
export function courseBrandForSyntheticFixture(fixture?: SyntheticBrandFixture | null): CourseBrand {
  if (fixture?.kind !== 'synthetic-course-presentation') return neutral
  switch (fixture.preset) {
    case 'deep-green-ripple': return ripple
    case 'indigo-lines': return lines
    default: return neutral
  }
}
