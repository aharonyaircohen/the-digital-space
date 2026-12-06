import type {Access, CollectionConfig, PayloadRequest} from 'payload'

const admin = ({req}: {req: PayloadRequest}) => (req.user as {role?: string; disabled?: boolean} | null)?.role === 'admin'
  && !(req.user as {disabled?: boolean} | null)?.disabled

const adminOnly: Access = admin

export const CourseScreenings: CollectionConfig = {
  slug: 'course-screenings',
  labels: {singular: 'Screening record', plural: 'Screening records'},
  admin: {useAsTitle: 'slug', defaultColumns: ['createdAt', 'slug', 'outcome', 'wordingVersion', 'course']},
  access: {read: adminOnly, create: () => false, update: () => false, delete: () => false},
  timestamps: true,
  fields: [
    {
      name: 'outcome',
      type: 'select',
      required: true,
      options: [
        {label: 'Passed', value: 'passed'},
        {label: 'Stopped', value: 'stopped'},
      ],
    },
    {name: 'wordingVersion', type: 'text', required: true, maxLength: 128},
    {name: 'slug', type: 'text', required: true, maxLength: 100},
    {name: 'course', type: 'relationship', relationTo: 'courses', index: true},
  ],
}
