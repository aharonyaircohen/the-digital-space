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
    {name: 'provider', label: 'ספק', type: 'text', required: true},
    {name: 'externalEventId', label: 'מזהה אירוע חיצוני', type: 'text', required: true},
    {name: 'payload', label: 'נתוני האירוע', type: 'json', required: true},
    {name: 'status', label: 'מצב', type: 'select', options: [{value:'pending',label:'ממתין'}, {value:'failed',label:'נכשל'}, {value:'processed',label:'עובד בהצלחה'}], defaultValue: 'pending', required: true, index: true},
    {name: 'error', label: 'שגיאה', type: 'textarea'},
    {name: 'receivedAt', label: 'מועד קבלה', type: 'date', required: true, defaultValue: () => new Date().toISOString()},
    {name: 'processedAt', label: 'מועד עיבוד', type: 'date'},
    retryField,
  ],
}
