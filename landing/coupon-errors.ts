export type CouponErrorCode =
  | 'invalid'
  | 'expired'
  | 'inactive'
  | 'exhausted'
  | 'rate_limited'
  | 'denied'
  | 'unavailable'

export const COUPON_ERRORS: Record<CouponErrorCode, string> = {
  invalid: 'קוד המלגה אינו תקין או שפג תוקפו.',
  expired: 'תוקף קוד המלגה פג.',
  inactive: 'קוד המלגה אינו תקין או שפג תוקפו.',
  exhausted: 'קוד המלגה כבר מוצה.',
  rate_limited: 'נעשו יותר מדי ניסיונות. אפשר לנסות שוב בעוד רבע שעה.',
  denied: 'לא ניתן להשתמש בקוד המלגה עם כתובת זו.',
  unavailable: 'לא הצלחנו להשלים את הרישום כרגע. אפשר לנסות שוב בעוד רגע.',
}
