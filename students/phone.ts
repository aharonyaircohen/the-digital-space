export function normalizePhone(value: string | null | undefined): string | null {
  if (!value) return null
  const compact = value.trim().replace(/[\s().\u200e\u200f\u061c-]/g, '')
  const israeli = /^(?:0|(?:\+?972|00972)0?)(5\d{8}|7\d{8}|[23489]\d{7})$/.exec(compact)
  if (israeli) return '+972' + israeli[1]
  if (compact.startsWith('+972')) return null
  return /^\+[1-9]\d{1,14}$/.test(compact) ? compact : null
}
