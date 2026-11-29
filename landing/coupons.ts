import {APIError, type Access, type CollectionConfig, type PayloadRequest} from 'payload'
import {isValidCouponCode, normalizeCouponCode} from './coupon-code'

const admin = ({req}: {req: PayloadRequest}) => (req.user as {role?: string; disabled?: boolean} | null)?.role === 'admin'
  && !(req.user as {disabled?: boolean} | null)?.disabled

const adminOnly: Access = admin

export const Coupons: CollectionConfig = {
  slug: 'coupons',
  labels: {singular: 'קופון מלגה', plural: 'קופוני מלגה'},
  admin: {
    useAsTitle: 'code',
    defaultColumns: ['code', 'course', 'uses', 'maxUses', 'active', 'expiresAt'],
    description: 'קופונים להנחה מלאה. בשלב 1 הקוד מוזן בפורטל ומקנה הרשמה בלי תשלום ב-Grow.',
  },
  access: {read: adminOnly, create: adminOnly, update: adminOnly, delete: adminOnly},
  hooks: {
    beforeValidate: [
      ({data}) => {
        if (!data) return data
        if (data.code !== undefined) {
          const code = normalizeCouponCode(data.code)
          if (!code || !isValidCouponCode(code)) {
            throw new APIError('קוד הקופון אינו תקין. השתמשו באותיות, ספרות, מקף או קו תחתון.', 400, null, true)
          }
          data.code = code
        }
        return data
      },
    ],
  },
  fields: [
    {name: 'code', type: 'text', label: 'קוד', required: true, maxLength: 40,
      admin: {description: 'מנורמל לאותיות גדולות. ייחודי לכל קורס.'}},
    {name: 'course', type: 'relationship', relationTo: 'courses', label: 'קורס', required: true, index: true},
    {name: 'maxUses', type: 'number', label: 'מספר מימושים מותר', required: true, min: 1, defaultValue: 1},
    {name: 'uses', type: 'number', label: 'מימושים שבוצעו', min: 0, defaultValue: 0,
      access: {create: () => false, update: () => false},
      admin: {readOnly: true, description: 'מתעדכן אוטומטית בזמן מימוש.'}},
    {name: 'active', type: 'checkbox', label: 'פעיל', defaultValue: true},
    {name: 'expiresAt', type: 'date', label: 'תוקף', admin: {date: {pickerAppearance: 'dayAndTime'}}},
  ],
}

export const CouponRedemptions: CollectionConfig = {
  slug: 'coupon-redemptions',
  labels: {singular: 'מימוש קופון', plural: 'מימושי קופונים'},
  admin: {useAsTitle: 'email', defaultColumns: ['createdAt', 'email', 'coupon', 'course']},
  access: {read: adminOnly, create: () => false, update: () => false, delete: () => false},
  fields: [
    {name: 'coupon', type: 'relationship', relationTo: 'coupons', label: 'קופון', required: true, index: true},
    {name: 'course', type: 'relationship', relationTo: 'courses', label: 'קורס', required: true, index: true},
    {name: 'email', type: 'email', label: 'אימייל', required: true, index: true},
    {name: 'payment', type: 'relationship', relationTo: 'payments', label: 'תשלום'},
    {name: 'user', type: 'relationship', relationTo: 'users', label: 'לומד'},
  ],
}

export const CouponGuesses: CollectionConfig = {
  slug: 'coupon-guesses',
  labels: {singular: 'ניחוש קופון', plural: 'ניחושי קופונים'},
  admin: {hidden: true, useAsTitle: 'email'},
  access: {read: () => false, create: () => false, update: () => false, delete: () => false},
  fields: [
    {name: 'ip', type: 'text', label: 'IP', required: true, maxLength: 64, index: true},
    {name: 'email', type: 'email', label: 'אימייל', required: true, index: true},
  ],
}
