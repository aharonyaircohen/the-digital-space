import type { Access, CollectionConfig, Field } from 'payload'

const adminRead: Access = ({req}) => req.user?.role === 'admin' && !req.user.disabled
const deny = () => false
export const integrationAccess = {create: deny, read: adminRead, update: deny, delete: deny}
export const retryField: Field = {name: 'retryIntegration', type: 'ui',
  admin: {components: {Field: './app/(payload)/admin/_components/retry-integration#RetryIntegration'}}}

export const WebhookInbox: CollectionConfig = {
  slug: 'webhook-inbox',
  labels: {singular: 'אירוע נכנס', plural: 'אירועים נכנסים'},
  access: integrationAccess,
  defaultSort: '-receivedAt',
  indexes: [{fields: ['provider', 'externalEventId'], unique: true}],
  admin: {useAsTitle: 'externalEventId',
    defaultColumns: ['provider', 'externalEventId', 'status', 'error', 'receivedAt', 'processedAt']},
  fields: [
    {name: 'provider', type: 'text', required: true},
    {name: 'externalEventId', type: 'text', required: true},
    {name: 'payload', type: 'json', required: true},
    {name: 'status', type: 'select', options: ['pending', 'failed', 'processed'], defaultValue: 'pending', required: true, index: true},
    {name: 'error', type: 'textarea'},
    {name: 'receivedAt', type: 'date', required: true, defaultValue: () => new Date().toISOString()},
    {name: 'processedAt', type: 'date'},
    retryField,
  ],
}
