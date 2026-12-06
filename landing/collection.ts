import type {Access, CollectionConfig, PayloadRequest} from 'payload'

const admin = ({req}: {req: PayloadRequest}) => (req.user as {role?: string; disabled?: boolean} | null)?.role === 'admin'
  && !(req.user as {disabled?: boolean} | null)?.disabled

const adminOnly: Access = admin

export const CourseConsents: CollectionConfig = {
  slug: 'course-consents',
  labels: {singular: 'הסכמה לתשלום', plural: 'הסכמות לתשלום'},
  admin: {useAsTitle: 'email', defaultColumns: ['createdAt', 'email', 'firstName', 'lastName', 'course', 'wordingVersion', 'marketingOptIn'], components: {beforeListTable: ['./app/(payload)/admin/_components/unpaid-consents#UnpaidConsentsLink']}},
  access: {read: adminOnly, create: () => false, update: () => false, delete: adminOnly},
  fields: [
    {name: 'firstName', type: 'text', label: 'שם פרטי', required: true, maxLength: 80},
    {name: 'lastName', type: 'text', label: 'שם משפחה', required: true, maxLength: 80},
    {name: 'email', type: 'email', label: 'אימייל', required: true, index: true},
    {name: 'phone', type: 'text', label: 'טלפון', maxLength: 30},
    {name: 'course', type: 'relationship', relationTo: 'courses', label: 'קורס', index: true},
    {name: 'screening', type: 'relationship', relationTo: 'course-screenings', label: 'Screening record', index: true},
    {name: 'slug', type: 'text', label: 'מזהה קורס', required: true, maxLength: 100},
    {name: 'wordingVersion', type: 'text', label: 'גרסת ניסוח', required: true, maxLength: 20},
    {name: 'wording', type: 'textarea', label: 'ניסוח שאושר', required: true},
    {name: 'marketingOptIn', type: 'checkbox', label: 'הסכמה לדיוור', defaultValue: false, admin: {readOnly: true}},
    {name: 'marketingWordingVersion', type: 'text', label: 'גרסת ניסוח דיוור', maxLength: 20, admin: {readOnly: true}},
    {name: 'marketingWording', type: 'textarea', label: 'ניסוח דיוור שהוצג', admin: {readOnly: true}},
  ],
}
