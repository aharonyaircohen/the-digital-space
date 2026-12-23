import type { CollectionConfig } from 'payload'
import { integrationAccess, retryField } from '../integrations/collections'
import { eventTypes } from '../integrations/config'
import { progressStatuses } from './domain'

const deny = () => false
const access = {create: deny, read: deny, update: deny, delete: deny}

export const LessonProgressRecords: CollectionConfig = {
  slug: 'lesson-progress', labels: {singular:"Lesson progress record", plural:"Lesson progress records"},
  admin: {hidden: true},
  access,
  indexes: [{fields: ['user', 'lesson'], unique: true}],
  fields: [
    {name: 'user', label: "User", type: 'relationship', relationTo: 'users', required: true, index: true},
    {name: 'lesson', label: "Lesson", type: 'relationship', relationTo: 'lessons', required: true, index: true},
    {name: 'status', label: 'Status', type: 'select', options: progressStatuses.map((value, index) => ({value, label: ['Not started', 'In progress', 'Completed'][index]})), required: true, defaultValue: 'not_started'},
    {name: 'firstViewedAt', label: "First viewed at", type: 'date'},
    {name: 'completedAt', label: "Completed at", type: 'date'},
    {name: 'lastViewedAt', label: "Last viewed at", type: 'date'},
    {name: 'lastPositionSeconds', label: "Last position seconds", type: 'number', min: 0},
    {name: 'lastPositionCapturedAt', label: "Last position captured at", type: 'date'},
  ],
}

export const DomainEvents: CollectionConfig = {
  slug: 'domain-events',
  labels: {singular: 'Delivery event', plural: 'Delivery events'},
  defaultSort: '-createdAt',
  admin: {useAsTitle: 'idempotencyKey',
    components: {beforeListTable: ['./app/(payload)/admin/_components/retry-integration#RequeueSkipped']},
    defaultColumns: ['type', 'status', 'attempts', 'nextAttemptAt', 'lastError', 'processedAt']},
  access: integrationAccess,
  fields: [
    {name: 'type', label: 'Event type', type: 'select', options: [...eventTypes.map((value,i) => ({value,label:['Lesson completed','Course completed','Opening survey submitted','Closing survey submitted'][i]})), {value:'grow_approve_transaction',label:'Grow payment approval'}], required: true},
    {name: 'userId', label: 'Learner ID', type: 'number', index: true},
    {name: 'courseId', label: 'Course ID', type: 'number', index: true},
    {name: 'payload', label: 'Event payload', type: 'json', required: true},
    {name: 'idempotencyKey', label: 'Idempotency key', type: 'text', required: true, unique: true},
    {name: 'attempts', label: 'Attempts', type: 'number', required: true, defaultValue: 0, min: 0},
    {name: 'lastError', label: 'Last error', type: 'textarea'},
    {name: 'processedAt', label: 'Processed at', type: 'date'},
    {name: 'status', label: 'Status', type: 'select', options: [
      {value:'pending',label:'Pending'}, {value:'failed',label:'Failed'}, {value:'delivered',label:'Delivered'},
      {value:'dead',label:'Permanently failed'}, {value:'skipped_not_configured',label:'Skipped — not configured'},
      {value:'skipped_ineligible',label:'Skipped — ineligible'},
    ],
      defaultValue: 'pending', required: true},
    {name: 'nextAttemptAt', label: 'Next attempt at', type: 'date', required: true, defaultValue: () => new Date().toISOString()},
    retryField,
  ],
}
