import type {Access, CollectionConfig, PayloadRequest} from 'payload'

const admin = ({req}: {req: PayloadRequest}) => (req.user as {role?: string; disabled?: boolean} | null)?.role === 'admin'
  && !(req.user as {disabled?: boolean} | null)?.disabled

const adminOnly: Access = admin

export const CourseInterest: CollectionConfig = {
  slug: 'course-interest',
  labels: {singular: 'Course interest record', plural: 'Course interest records'},
  admin: {
    useAsTitle: 'email',
    defaultColumns: ['createdAt', 'name', 'email', 'phone', 'course', 'marketingOptIn', 'source'],
    description: 'Interest records from the public form. Evidence only; these are not users or enrollments.',
    components: {
      beforeListTable: ['./app/(payload)/admin/_components/course-interest#CourseInterestExportLink'],
    },
  },
  access: {read: adminOnly, create: () => false, update: () => false, delete: adminOnly},
  fields: [
    {name: 'name', type: 'text', label: 'Name', required: true, maxLength: 120},
    {name: 'email', type: 'email', label: 'Email', required: true, index: true},
    {name: 'phone', type: 'text', label: 'Phone', maxLength: 30},
    {name: 'course', type: 'relationship', relationTo: 'courses', label: 'Course', index: true},
    {name: 'slug', type: 'text', label: 'Course ID', required: true, maxLength: 100},
    {name: 'marketingOptIn', type: 'checkbox', label: 'Marketing consent', defaultValue: false, admin: {readOnly: true}},
    {name: 'marketingWordingVersion', type: 'text', label: 'Marketing wording version', maxLength: 20, admin: {readOnly: true}},
    {name: 'marketingWording', type: 'textarea', label: 'Displayed marketing wording', admin: {readOnly: true}},
    {name: 'source', type: 'text', label: 'Source', required: true, maxLength: 40, defaultValue: 'interest_form'},
  ],
}

export const CourseInterestAttempts: CollectionConfig = {
  slug: 'course-interest-attempts',
  labels: {singular: 'Interest form attempt', plural: 'Interest form attempts'},
  admin: {hidden: true, useAsTitle: 'email'},
  access: {read: () => false, create: () => false, update: () => false, delete: () => false},
  fields: [
    {name: 'ip', type: 'text', label: 'IP', required: true, maxLength: 64, index: true},
    {name: 'email', type: 'email', label: 'Email', required: true, index: true},
  ],
}
