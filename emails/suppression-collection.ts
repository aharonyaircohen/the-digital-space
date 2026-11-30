import { APIError, type Access, type CollectionConfig } from 'payload'
import { emailPattern, isSuppressionReason, normalizeSuppressionEmail } from './suppression.ts'

type AdminUser = {role?: string; disabled?: boolean} | null
const admin: Access = ({req}) => (req.user as AdminUser)?.role === 'admin' && !(req.user as AdminUser)?.disabled
const deny = () => false

export function isActiveEmailUniqueError(error: unknown, depth = 0): boolean {
  if (!error || depth > 6) return false
  if (typeof error === 'string') {
    return /email_suppressions_email_active_idx|value must be unique|חייב להיות ייחודי/i.test(error)
  }
  if (typeof error !== 'object') return false
  if (Array.isArray(error)) return error.some(item => isActiveEmailUniqueError(item, depth + 1))
  const value = error as {cause?: unknown; code?: unknown; constraint?: unknown; message?: unknown; data?: unknown; errors?: unknown}
  if (value.code === '23505') return true
  return isActiveEmailUniqueError(String(value.constraint ?? ''), depth + 1)
    || isActiveEmailUniqueError(String(value.message ?? ''), depth + 1)
    || isActiveEmailUniqueError(value.errors, depth + 1)
    || isActiveEmailUniqueError(value.data, depth + 1)
    || isActiveEmailUniqueError(value.cause, depth + 1)
}

export const EmailSuppressions: CollectionConfig = {
  slug: 'email-suppressions',
  labels: {singular: 'כתובת חסומה', plural: 'רשימת חסימת מיילים'},
  defaultSort: '-createdAt',
  admin: {
    useAsTitle: 'email',
    defaultColumns: ['email', 'reason', 'note', 'createdAt', 'clearedAt'],
    description: 'כתובת ברשימה לא תקבל מייל מהמערכת (מיילי קורס ודיוור). אין ייבוא אוטומטי מ-Smoove או מ-Brevo.',
  },
  access: {read: admin, create: admin, update: deny, delete: deny},
  hooks: {
    afterError: [({error}) => {
      if (!isActiveEmailUniqueError(error)) return
      // routeError runs this hook for REST/GraphQL requests. Returning the response keeps the
      // 409 and public Hebrew message instead of letting a raw 23505 escape.
      return {response: {message: 'הכתובת כבר ברשימת החסימה.', errors: []}, status: 409}
    }],
    beforeValidate: [async ({data, originalDoc, operation, req}) => {
      if (!data) return data
      if (operation === 'update') throw new APIError('אין לערוך רשומת חסימה. יש להסיר את החסימה ואז להוסיף מחדש.', 400, null, true)
      if (typeof data.email === 'string') data.email = normalizeSuppressionEmail(data.email)
      if (!data.email || !emailPattern.test(String(data.email))) {
        throw new APIError('כתובת המייל אינה תקינה.', 400, null, true)
      }
      if (!isSuppressionReason(data.reason)) throw new APIError('יש לבחור סיבת חסימה תקינה.', 400, null, true)
      if (typeof data.note === 'string') data.note = data.note.trim() || null
      if (req.user?.id) data.createdBy = Number(req.user.id)
      data.clearedAt = null
      data.clearedBy = null
      data.clearedNote = null
      const existing = await req.payload.find({
        collection: 'email-suppressions', overrideAccess: true, depth: 0, limit: 1,
        where: {and: [{email: {equals: data.email}}, {clearedAt: {exists: false}}]},
      })
      if (existing.totalDocs && existing.docs[0]?.id !== originalDoc?.id) {
        throw new APIError('הכתובת כבר ברשימת החסימה.', 409, null, true)
      }
      return data
    }],
  },
  fields: [
    {name: 'email', type: 'text', label: 'כתובת מייל', required: true, index: true, admin: {description: 'מנורמלת לאותיות קטנות. חסימה לפי כתובת, לכל הקורסים.'}},
    {name: 'reason', type: 'select', label: 'סיבת חסימה', required: true, defaultValue: 'manual', options: [
      {value: 'manual', label: 'ידני'},
      {value: 'hard_bounce', label: 'חזרה קשה'},
      {value: 'complaint', label: 'תלונת ספאם'},
      {value: 'invalid', label: 'כתובת לא תקינה'},
    ]},
    {name: 'note', type: 'text', label: 'סיבה / הערה'},
    {name: 'createdBy', type: 'relationship', relationTo: 'users', label: 'נוסף על ידי', admin: {readOnly: true},
      access: {update: () => false}},
    {name: 'clearedAt', type: 'date', label: 'הוסר ב־', admin: {readOnly: true, date: {pickerAppearance: 'dayAndTime'}},
      access: {create: () => false, update: () => false}},
    {name: 'clearedBy', type: 'relationship', relationTo: 'users', label: 'הוסר על ידי', admin: {readOnly: true},
      access: {create: () => false, update: () => false}},
    {name: 'clearedNote', type: 'text', label: 'הערת הסרה', admin: {readOnly: true},
      access: {create: () => false, update: () => false}},
    {name: 'clear', type: 'ui', admin: {components: {Field: './app/(payload)/admin/_components/email-suppression#ClearEmailSuppression'}}},
  ],
}
