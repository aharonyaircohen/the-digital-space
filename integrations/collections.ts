import type { Access, CollectionConfig, Field } from 'payload'

const adminRead: Access = ({req}) => req.user?.role === 'admin' && !req.user.disabled
const deny = () => false
export const integrationAccess = {create: deny, read: adminRead, update: deny, delete: deny}
export const retryField: Field = {name: 'retryIntegration', label: "Retry integration", type: 'ui',
  admin: {components: {Field: './app/(payload)/admin/_components/retry-integration#RetryIntegration'}}}

export const WebhookInbox: CollectionConfig = {
  slug: 'webhook-inbox',
  labels: {singular: 'Incoming event', plural: 'Incoming events'},
  access: integrationAccess,
  defaultSort: '-receivedAt',
  indexes: [{fields: ['provider', 'externalEventId'], unique: true}],
  admin: {useAsTitle: 'externalEventId',
    defaultColumns: ['provider', 'externalEventId', 'status', 'error', 'receivedAt', 'processedAt']},
  fields: [
    {name: 'provider', label: 'Provider', type: 'text', required: true},
    {name: 'externalEventId', label: 'External event ID', type: 'text', required: true},
    {name: 'payload', label: 'Event payload', type: 'json', required: true},
    {name: 'status', label: 'Status', type: 'select', options: [{value:'pending',label:'Pending'}, {value:'failed',label:'Failed'}, {value:'processed',label:'Processed'}], defaultValue: 'pending', required: true, index: true},
    {name: 'error', label: 'Error', type: 'textarea'},
    {name: 'receivedAt', label: 'Received at', type: 'date', required: true, defaultValue: () => new Date().toISOString()},
    {name: 'processedAt', label: 'Processed at', type: 'date'},
    retryField,
  ],
}
