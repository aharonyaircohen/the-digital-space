export const COUPON_CODE_MAX = 40
export const COUPON_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,39}$/

export function normalizeCouponCode(raw: unknown): string | null {
  if (raw == null) return null
  if (typeof raw !== 'string') return null
  const code = raw.trim().toUpperCase()
  if (!code) return null
  return code
}

export function isValidCouponCode(code: string): boolean {
  return code.length <= COUPON_CODE_MAX && COUPON_CODE_PATTERN.test(code)
}
