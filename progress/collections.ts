import type { CollectionConfig } from 'payload'
import { integrationAccess, retryField } from '../integrations/collections'
import { eventTypes } from '../integrations/config'
import { progressStatuses } from './domain'

const deny = () => false
const access = {create: deny, read: deny, update: deny, delete: deny}

export const LessonProgressRecords: CollectionConfig = {
  slug: 'lesson-progress',
  admin: {hidden: true},
  access,
  indexes: [{fields: ['user', 'lesson'], unique: true}],
  fields: [
    {name: 'user', type: 'relationship', relationTo: 'users', required: true, index: true},
    {name: 'lesson', type: 'relationship', relationTo: 'lessons', required: true, index: true},
    {name: 'status', label: 'מצב', type: 'select', options: [...progressStatuses], required: true, defaultValue: 'not_started'},
    {name: 'firstViewedAt', type: 'date'},
    {name: 'completedAt', type: 'date'},
    {name: 'lastViewedAt', type: 'date'},
    {name: 'lastPositionSeconds', type: 'number', min: 0},
    {name: 'lastPositionCapturedAt', type: 'date'},
  ],
}

export const DomainEvents: CollectionConfig = {
  slug: 'domain-events',
  labels: {singular: 'אירוע למסירה', plural: 'אירועים למסירה'},
  defaultSort: '-createdAt',
  admin: {useAsTitle: 'idempotencyKey',
    components: {beforeListTable: ['./app/(payload)/admin/_components/retry-integration#RequeueSkipped']},
    defaultColumns: ['type', 'status', 'attempts', 'nextAttemptAt', 'lastError', 'processedAt']},
  access: integrationAccess,
  fields: [
    {name: 'type', label: 'סוג אירוע', type: 'select', options: [...eventTypes.map((value,i) => ({value,label:['שיעור הושלם','קורס הושלם','נשלח סקר פתיחה','נשלח סקר סיום'][i]})), {value:'grow_approve_transaction',label:'אישור תשלום ל-Grow'}], required: true},
    {name: 'userId', label: 'מזהה לומד', type: 'number', index: true},
    {name: 'courseId', label: 'מזהה קורס', type: 'number', index: true},
    {name: 'payload', label: 'נתוני האירוע', type: 'json', required: true},
    {name: 'idempotencyKey', label: 'מזהה חד-פעמי', type: 'text', required: true, unique: true},
    {name: 'attempts', label: 'מספר ניסיונות', type: 'number', required: true, defaultValue: 0, min: 0},
    {name: 'lastError', label: 'שגיאה אחרונה', type: 'textarea'},
    {name: 'processedAt', label: 'מועד עיבוד', type: 'date'},
    {name: 'status', label: 'מצב', type: 'select', options: [
      {value:'pending',label:'ממתין'}, {value:'failed',label:'נכשל'}, {value:'delivered',label:'נמסר'},
      {value:'dead',label:'הופסק בעקבות כשל'}, {value:'skipped_not_configured',label:'דולג עקב חוסר הגדרה'},
      {value:'skipped_ineligible',label:'דולג עקב חוסר זכאות'},
    ],
      defaultValue: 'pending', required: true},
    {name: 'nextAttemptAt', label: 'מועד ניסיון הבא', type: 'date', required: true, defaultValue: () => new Date().toISOString()},
    retryField,
  ],
}
