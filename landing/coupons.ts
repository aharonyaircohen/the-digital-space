import {APIError, type Access, type CollectionConfig, type PayloadRequest} from 'payload'
import {isValidCouponCode, normalizeCouponCode} from './coupon-code'

const admin = ({req}: {req: PayloadRequest}) => (req.user as {role?: string; disabled?: boolean} | null)?.role === 'admin'
  && !(req.user as {disabled?: boolean} | null)?.disabled

const adminOnly: Access = admin

export const Coupons: CollectionConfig = {
  slug: 'coupons',
  labels: {singular: 'Coupon', plural: 'Coupons'},
  admin: {
    useAsTitle: 'code',
    defaultColumns: ['code', 'course', 'uses', 'maxUses', 'active', 'expiresAt'],
    description: 'Leave Final price empty for a full scholarship. A final price reserves a discounted paid checkout; minimum 100 agorot.',
  },
  access: {read: adminOnly, create: adminOnly, update: adminOnly, delete: adminOnly},
  hooks: {
    beforeValidate: [
      ({data}) => {
        if (!data) return data
        if (data.code !== undefined) {
          const code = normalizeCouponCode(data.code)
          if (!code || !isValidCouponCode(code)) {
            throw new APIError('Invalid coupon code. Use letters, numbers, hyphens or underscores.', 400, null, true)
          }
          data.code = code
        }
        if(data.maxUses!==undefined && (!Number.isSafeInteger(data.maxUses)||data.maxUses<1))throw new APIError('Maximum uses must be a positive whole number.',400,null,true)
        if(data.allowedEmail!==undefined)data.allowedEmail=typeof data.allowedEmail==='string'?data.allowedEmail.trim().toLowerCase():data.allowedEmail
        return data
      },
    ],
  },
  fields: [
    {name: 'code', type: 'text', label: 'Code', required: true, maxLength: 40,
      admin: {description: 'Normalized to uppercase. Unique within each course.'}},
    {name: 'course', type: 'relationship', relationTo: 'courses', label: 'Course', required: true, index: true},
    {name:'finalPriceMinor',type:'number',label:'Final price (agorot)',min:100,admin:{description:'Optional fixed final ILS price. 100 = 1 ILS. Must be less than the course list price.'},validate:(value:unknown)=>value==null||Number.isSafeInteger(value)||'Use whole agorot.'},
    {name:'allowedEmail',type:'email',label:'Allowed account email',admin:{description:'Optional. Matched against the signed-in account, case-insensitive.'}},
    {name: 'maxUses', type: 'number', label: 'Maximum uses', required: true, min: 1, defaultValue: 1},
    {name: 'uses', type: 'number', label: 'Uses', min: 0, defaultValue: 0,
      access: {create: () => false, update: () => false},
      admin: {readOnly: true, description: 'Updated automatically on redemption.'}},
    {name: 'active', type: 'checkbox', label: 'Active', defaultValue: true},
    {name: 'expiresAt', type: 'date', label: 'Expires at', admin: {date: {pickerAppearance: 'dayAndTime'}}},
  ],
}

export const CouponRedemptions: CollectionConfig = {
  slug: 'coupon-redemptions',
  labels: {singular: 'Coupon redemption', plural: 'Coupon redemptions'},
  admin: {useAsTitle: 'email', defaultColumns: ['createdAt', 'email', 'coupon', 'course']},
  access: {read: adminOnly, create: () => false, update: () => false, delete: () => false},
  fields: [
    {name: 'coupon', type: 'relationship', relationTo: 'coupons', label: 'Coupon', required: true, index: true},
    {name: 'course', type: 'relationship', relationTo: 'courses', label: 'Course', required: true, index: true},
    {name: 'email', type: 'email', label: 'Email', required: true, index: true},
    {name: 'payment', type: 'relationship', relationTo: 'payments', label: 'Payment'},
    {name: 'user', type: 'relationship', relationTo: 'users', label: 'Learner'},
  ],
}

export const CouponGuesses: CollectionConfig = {
  slug: 'coupon-guesses',
  labels: {singular: 'Coupon attempt', plural: 'Coupon attempts'},
  admin: {hidden: true, useAsTitle: 'email'},
  access: {read: () => false, create: () => false, update: () => false, delete: () => false},
  fields: [
    {name: 'ip', type: 'text', label: 'IP', required: true, maxLength: 64, index: true},
    {name: 'email', type: 'email', label: 'Email', required: true, index: true},
  ],
}
