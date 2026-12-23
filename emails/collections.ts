import {emailsAdminMessage} from './admin-copy.ts'
import { APIError, type Access, type CollectionConfig } from 'payload'
import { contentProblems } from './render.ts'
import { testSendDisplayStatus, type TestSendStoredStatus } from './test-send.ts'

type AdminUser = {role?: string; disabled?: boolean} | null
const admin: Access = ({req}) => (req.user as AdminUser)?.role === 'admin' && !(req.user as AdminUser)?.disabled
const deny = () => false
const dateTime = {date: {pickerAppearance: 'dayAndTime' as const}}

export const CourseEmails: CollectionConfig = {
  slug: 'course-emails',
  labels: {singular: 'Course email', plural: 'Course emails'},
  defaultSort: 'sendAt',
  admin: {
    useAsTitle: 'title',
    defaultColumns: ['title', 'course', 'trigger', 'sendAt', 'status'],
    description: 'Emails sent by the portal to learners. Only approved templates send when server sending is enabled. Each learner receives each template at most once.',
  },
  access: {read: admin, create: admin, update: admin, delete: admin},
  indexes: [{fields: ['course', 'key'], unique: true}],
  hooks: {
    beforeValidate: [({data, originalDoc}) => {
      if (!data) return data
      const merged = {...originalDoc, ...data}
      if (merged.trigger === 'scheduled' && !merged.sendAt) throw new APIError('Scheduled emails require a send time.', 400, null, true)
      if (merged.sendAt && merged.sendUntil && new Date(merged.sendUntil) <= new Date(merged.sendAt)) {
        throw new APIError('The send window must end after the send time.', 400, null, true)
      }
      if (merged.status === 'approved') {
        const problems = contentProblems({subject: merged.subject ?? '', body: merged.body ?? '', ctaLabel: merged.ctaLabel, ctaUrl: merged.ctaUrl})
        if (problems.length) throw new APIError('Cannot approve this email: ' + problems.map(emailsAdminMessage).join(' '), 400, null, true)
      }
      return data
    }],
  },
  fields: [
    {name: 'course', type: 'relationship', relationTo: 'courses', label: 'Course', required: true, index: true},
    {name: 'key', type: 'text', label: 'ID', required: true, maxLength: 60, admin: {description: 'Stable, unique key within the course, for example day-1.'}},
    {name: 'title', type: 'text', label: 'Internal name', required: true},
    {name: 'status', type: 'select', label: 'Status', required: true, defaultValue: 'draft', index: true, options: [
      {value: 'draft', label: 'Draft'}, {value: 'approved', label: 'Approved for sending'}, {value: 'paused', label: 'Paused'},
    ]},
    {name: 'trigger', type: 'select', label: 'Send trigger', required: true, defaultValue: 'scheduled', options: [
      {value: 'enrollment', label: 'On enrollment'}, {value: 'scheduled', label: 'Scheduled'},
    ]},
    {name: 'sendAt', type: 'date', label: 'Send time', index: true, admin: {...dateTime, description: 'For scheduled emails. Learners enrolling after this time receive it until the send window closes.'}},
    {name: 'sendUntil', type: 'date', label: 'Send window ends at', admin: {...dateTime, description: 'Leave blank for 12 hours after the send time. For enrollment emails, blank means no limit.'}},
    {name: 'notBefore', type: 'date', label: 'Enrollment cutoff', admin: {...dateTime, description: 'For enrollment emails, enrollments before this cutoff do not receive the email.'}},
    {name: 'subject', type: 'text', label: 'Subject', required: true, maxLength: 200},
    {name: 'body', type: 'textarea', label: 'Body', required: true, admin: {rows: 12,
      description: 'Plain text. Separate paragraphs with a blank line. Variables: {{firstName}}, {{courseTitle}}, {{courseUrl}}, {{unsubscribeUrl}}. A [[...]] review marker indicates missing details and blocks approval.'}},
    {name: 'ctaLabel', type: 'text', label: 'Button label', maxLength: 60},
    {name: 'ctaUrl', type: 'text', label: 'Button URL', maxLength: 500, admin: {description: 'For example {{courseUrl}}.'}},
    {name: 'requiresLesson', type: 'relationship', relationTo: 'lessons', label: 'Required recording lesson', admin: {description: 'The daily email waits for this recording lesson. Leave blank only when not applicable; the email will be held in that case.'}, index: false},
    {name: 'preview', label: "Preview", type: 'ui', admin: {components: {Field: './app/(payload)/admin/_components/email-preview-field#EmailPreviewField'}}},
  ],
}

export const EmailSends: CollectionConfig = {
  slug: 'email-sends',
  labels: {singular: 'Email send', plural: 'Email send log'},
  defaultSort: '-createdAt',
  admin: {defaultColumns: ['courseEmail', 'user', 'status', 'attempts', 'sentAt', 'lastError'],
    description: 'One record per learner and template. Unknown means the email may have been sent after a timeout, disconnect or provider error. It is not resent automatically: check the Brevo sending log and mark as sent or resend.'},
  access: {read: admin, create: deny, update: deny, delete: deny},
  indexes: [{fields: ['courseEmail', 'user'], unique: true}],
  fields: [
    {name: 'courseEmail', type: 'relationship', relationTo: 'course-emails', label: 'Email', required: true, index: true},
    {name: 'user', type: 'relationship', relationTo: 'users', label: 'Learner', required: true, index: true},
    {name: 'course', type: 'relationship', relationTo: 'courses', label: 'Course', required: true, index: true},
    {name: 'status', type: 'select', label: 'Status', required: true, defaultValue: 'sending', index: true, options: [
      {value: 'sending', label: 'Sending'}, {value: 'sent', label: 'Sent'}, {value: 'failed', label: 'Failed — retry scheduled'}, {value: 'dead', label: 'Permanently failed'},
      {value: 'unknown', label: 'Unknown — review required'}, {value: 'expired', label: 'Send window closed'}, {value: 'skipped', label: 'Skipped — suppressed'},
    ]},
    {name: 'attempts', type: 'number', label: 'Attempts', required: true, defaultValue: 0, min: 0},
    {name: 'nextAttemptAt', type: 'date', label: 'Next attempt at'},
    {name: 'sentAt', type: 'date', label: 'Sent at'},
    {name: 'deliveryStatus', type: 'select', label: 'Delivery status', admin: {readOnly: true}, options: [
      {value: 'delivered', label: 'Delivered'}, {value: 'soft_bounce', label: 'Temporary bounce'}, {value: 'blocked', label: 'Blocked'},
      {value: 'hard_bounce', label: 'Hard bounce'}, {value: 'invalid_email', label: 'Invalid email address'},
      {value: 'spam', label: 'Spam complaint'}, {value: 'unsubscribed', label: 'Unsubscribed'},
    ]},
    {name: 'deliveryEventAt', type: 'date', label: 'Delivery event at', admin: {readOnly: true, ...dateTime}},
    {name: 'providerMessageId', type: 'text', label: 'Provider message ID'},
    {name: 'lastError', type: 'text', label: 'Last error'},
    {name: 'idempotencyKey', type: 'text', label: 'Idempotency key', admin: {readOnly: true}},
    {name: 'firstAttemptedAt', type: 'date', label: 'First attempt at', admin: {readOnly: true, ...dateTime}},
    {name: 'dedupeUntil', type: 'date', label: 'Unverified resend deadline', admin: {readOnly: true, ...dateTime,
      description: 'An unverified resend must leave before this deadline while Brevo still prevents duplicates. Otherwise it returns to Unknown.'}},
    {name: 'resolvedBy', type: 'relationship', relationTo: 'users', label: 'Resolved by', admin: {readOnly: true}},
    {name: 'resolvedAt', type: 'date', label: 'Resolved at', admin: {readOnly: true, ...dateTime}},
    {name: 'deliveryUncertain', type: 'checkbox', label: 'Original delivery may have succeeded', defaultValue: false, required: true, admin: {readOnly: true,
      description: 'Set once delivery was Unknown, even if a later retry fails. Resending after the deduplication window requires verified nondelivery.'}},
    {name: 'resendConfirmedNotDelivered', type: 'checkbox', label: 'Nondelivery verified in Brevo log', defaultValue: false, admin: {readOnly: true}},
    {name: 'resolve', label: "Resolve", type: 'ui', admin: {components: {Field: './app/(payload)/admin/_components/email-send-resolve#EmailSendResolve'}}},
  ],
}

export const EmailTestSends: CollectionConfig = {
  slug: 'email-test-sends',
  labels: {singular: 'Send test email', plural: 'Test email send log'},
  defaultSort: '-createdAt',
  forceSelect: {status: true, createdAt: true},
  admin: {
    hidden: true,
    useAsTitle: 'recipient',
    defaultColumns: ['courseEmail', 'admin', 'recipient', 'displayStatus', 'createdAt'],
    description: 'Test sends from the email preview, separate from the learner send log.',
  },
  access: {read: admin, create: deny, update: deny, delete: deny},
  fields: [
    {name: 'courseEmail', type: 'relationship', relationTo: 'course-emails', label: 'Template', index: true},
    {name: 'admin', type: 'relationship', relationTo: 'users', label: 'Administrator', index: true},
    {name: 'recipient', type: 'email', label: 'Recipient', required: true},
    {name: 'status', type: 'select', label: 'Status', required: true, defaultValue: 'pending', index: true,
      admin: {description: 'Persisted send status. Filters use stored values only.', disableListColumn: true},
      options: [
        {value: 'pending', label: 'Pending'}, {value: 'sent', label: 'Sent'}, {value: 'failed', label: 'Failed'},
        {value: 'unknown', label: 'Unknown'},
      ]},
    {name: 'displayStatus', type: 'select', label: 'Status', virtual: true,
      admin: {readOnly: true, disableListFilter: true},
      options: [
        {value: 'pending', label: 'Pending'}, {value: 'sent', label: 'Sent'}, {value: 'failed', label: 'Failed'},
        {value: 'unknown', label: 'Unknown'}, {value: 'unresolved', label: 'Unresolved'},
      ],
      hooks: {afterRead: [({data, siblingData}) => testSendDisplayStatus(
        (siblingData?.status ?? data?.status) as TestSendStoredStatus,
        (siblingData?.createdAt ?? data?.createdAt) as string | Date,
      )]},
    },
    {name: 'providerMessageId', type: 'text', label: 'Provider message ID', admin: {readOnly: true}},
  ],
}

