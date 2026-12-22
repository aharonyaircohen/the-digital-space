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
  labels: {singular: 'Suppressed email address', plural: 'Email suppression list'},
  defaultSort: '-createdAt',
  admin: {
    useAsTitle: 'email',
    defaultColumns: ['email', 'reason', 'note', 'createdAt', 'clearedAt'],
    description: 'Suppressed addresses receive no system email, including course and marketing email. No automatic import from Smoove or Brevo.',
  },
  access: {read: admin, create: admin, update: deny, delete: deny},
  hooks: {
    afterError: [({error}) => {
      if (!isActiveEmailUniqueError(error)) return
      // routeError runs this hook for REST/GraphQL requests. Returning the response keeps the
      // 409 and public Hebrew message instead of letting a raw 23505 escape.
      return {response: {message: 'The address is already suppressed.', errors: []}, status: 409}
    }],
    beforeValidate: [async ({data, originalDoc, operation, req}) => {
      if (!data) return data
      if (operation === 'update') throw new APIError('Suppression records cannot be edited. Remove suppression and add it again.', 400, null, true)
      if (typeof data.email === 'string') data.email = normalizeSuppressionEmail(data.email)
      if (!data.email || !emailPattern.test(String(data.email))) {
        throw new APIError('Enter a valid email address.', 400, null, true)
      }
      if (!isSuppressionReason(data.reason)) throw new APIError('Select a valid suppression reason.', 400, null, true)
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
        throw new APIError('The address is already suppressed.', 409, null, true)
      }
      return data
    }],
  },
  fields: [
    {name: 'email', type: 'text', label: 'Email address', required: true, index: true, admin: {description: 'Normalized to lowercase. Suppression applies to this address across all courses.'}},
    {name: 'reason', type: 'select', label: 'Suppression reason', required: true, defaultValue: 'manual', options: [
      {value: 'manual', label: 'Manual'},
      {value: 'hard_bounce', label: 'Hard bounce'},
      {value: 'complaint', label: 'Spam complaint'},
      {value: 'invalid', label: 'Invalid email address'},
    ]},
    {name: 'note', type: 'text', label: 'Reason or note'},
    {name: 'createdBy', type: 'relationship', relationTo: 'users', label: 'Added by', admin: {readOnly: true},
      access: {update: () => false}},
    {name: 'clearedAt', type: 'date', label: 'Removed at', admin: {readOnly: true, date: {pickerAppearance: 'dayAndTime'}},
      access: {create: () => false, update: () => false}},
    {name: 'clearedBy', type: 'relationship', relationTo: 'users', label: 'Removed by', admin: {readOnly: true},
      access: {create: () => false, update: () => false}},
    {name: 'clearedNote', type: 'text', label: 'Removal note', admin: {readOnly: true},
      access: {create: () => false, update: () => false}},
    {name: 'clear', label: "Clear", type: 'ui', admin: {components: {Field: './app/(payload)/admin/_components/email-suppression#ClearEmailSuppression'}}},
  ],
}
