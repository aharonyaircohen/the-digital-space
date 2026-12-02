import type {Access, CollectionConfig, PayloadRequest} from 'payload'

const admin = ({req}: {req: PayloadRequest}) => (req.user as {role?: string; disabled?: boolean} | null)?.role === 'admin'
  && !(req.user as {disabled?: boolean} | null)?.disabled

const adminOnly: Access = admin

export const CourseInterest: CollectionConfig = {
  slug: 'course-interest',
  labels: {singular: 'התעניינות בקורס', plural: 'התעניינות בקורסים'},
  admin: {
    useAsTitle: 'email',
    defaultColumns: ['createdAt', 'name', 'email', 'phone', 'course', 'marketingOptIn', 'source'],
    description: 'רשומות התעניינות מהטופס הציבורי. ראיות בלבד: אין כאן משתמשים או הרשמות.',
    components: {
      beforeListTable: ['./app/(payload)/admin/_components/course-interest#CourseInterestExportLink'],
    },
  },
  access: {read: adminOnly, create: () => false, update: () => false, delete: adminOnly},
  fields: [
    {name: 'name', type: 'text', label: 'שם', required: true, maxLength: 120},
    {name: 'email', type: 'email', label: 'אימייל', required: true, index: true},
    {name: 'phone', type: 'text', label: 'טלפון', maxLength: 30},
    {name: 'course', type: 'relationship', relationTo: 'courses', label: 'קורס', index: true},
    {name: 'slug', type: 'text', label: 'מזהה קורס', required: true, maxLength: 100},
    {name: 'marketingOptIn', type: 'checkbox', label: 'הסכמה לדיוור', defaultValue: false, admin: {readOnly: true}},
    {name: 'marketingWordingVersion', type: 'text', label: 'גרסת ניסוח דיוור', maxLength: 20, admin: {readOnly: true}},
    {name: 'marketingWording', type: 'textarea', label: 'ניסוח דיוור שהוצג', admin: {readOnly: true}},
    {name: 'source', type: 'text', label: 'מקור', required: true, maxLength: 40, defaultValue: 'interest_form'},
  ],
}

export const CourseInterestAttempts: CollectionConfig = {
  slug: 'course-interest-attempts',
  labels: {singular: 'ניסיון טופס התעניינות', plural: 'ניסיונות טופס התעניינות'},
  admin: {hidden: true, useAsTitle: 'email'},
  access: {read: () => false, create: () => false, update: () => false, delete: () => false},
  fields: [
    {name: 'ip', type: 'text', label: 'IP', required: true, maxLength: 64, index: true},
    {name: 'email', type: 'email', label: 'אימייל', required: true, index: true},
  ],
}
