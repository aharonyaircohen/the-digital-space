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
    {name: 'status', type: 'select', options: [...progressStatuses], required: true, defaultValue: 'not_started'},
    {name: 'firstViewedAt', type: 'date'},
    {name: 'completedAt', type: 'date'},
    {name: 'lastViewedAt', type: 'date'},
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
    {name: 'type', type: 'select', options: [...eventTypes], required: true},
    {name: 'userId', type: 'number', required: true, index: true},
    {name: 'courseId', type: 'number', required: true, index: true},
    {name: 'payload', type: 'json', required: true},
    {name: 'idempotencyKey', type: 'text', required: true, unique: true},
    {name: 'attempts', type: 'number', required: true, defaultValue: 0, min: 0},
    {name: 'lastError', type: 'textarea'},
    {name: 'processedAt', type: 'date'},
    {name: 'status', type: 'select', options: ['pending', 'failed', 'delivered', 'dead', 'skipped_not_configured', 'skipped_ineligible'],
      defaultValue: 'pending', required: true},
    {name: 'nextAttemptAt', type: 'date', required: true, defaultValue: () => new Date().toISOString()},
    retryField,
  ],
}
