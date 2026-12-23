import type {Access, CollectionConfig, PayloadRequest} from 'payload'

const admin = ({req}: {req: PayloadRequest}) => (req.user as {role?: string; disabled?: boolean} | null)?.role === 'admin'
  && !(req.user as {disabled?: boolean} | null)?.disabled

const adminOnly: Access = admin

export const CourseConsents: CollectionConfig = {
  slug: 'course-consents',
  labels: {singular: 'Course consent', plural: 'Course consents'},
  admin: {useAsTitle: 'email', defaultColumns: ['createdAt', 'email', 'firstName', 'lastName', 'course', 'wordingVersion', 'marketingOptIn'], components: {beforeListTable: ['./app/(payload)/admin/_components/unpaid-consents#UnpaidConsentsLink']}},
  access: {read: adminOnly, create: () => false, update: () => false, delete: adminOnly},
  fields: [
    {name: 'firstName', type: 'text', label: 'First name', required: true, maxLength: 80},
    {name: 'lastName', type: 'text', label: 'Last name', required: true, maxLength: 80},
    {name: 'email', type: 'email', label: 'Email', required: true, index: true},
    {name: 'phone', type: 'text', label: 'Phone', maxLength: 30},
    {name: 'course', type: 'relationship', relationTo: 'courses', label: 'Course', index: true},
    {name: 'screening', type: 'relationship', relationTo: 'course-screenings', label: 'Screening record', index: true},
    {name: 'slug', type: 'text', label: 'Course ID', required: true, maxLength: 100},
    {name: 'wordingVersion', type: 'text', label: 'Wording version', required: true, maxLength: 20},
    {name: 'wording', type: 'textarea', label: 'Approved wording', required: true},
    {name: 'marketingOptIn', type: 'checkbox', label: 'Marketing consent', defaultValue: false, admin: {readOnly: true}},
    {name: 'marketingWordingVersion', type: 'text', label: 'Marketing wording version', maxLength: 20, admin: {readOnly: true}},
    {name: 'marketingWording', type: 'textarea', label: 'Displayed marketing wording', admin: {readOnly: true}},
  ],
}
