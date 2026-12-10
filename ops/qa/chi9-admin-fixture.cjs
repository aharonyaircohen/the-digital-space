// Actual custom admin components. Only Payload context and Next navigation are stubbed.
// Local fetch responses are synthetic; no application/server connection exists.
'use strict'
exports.files = [
  'copy-email-set',
  'course-email-preview',
  'email-job-heartbeat',
  'email-preview',
  'grow-admin',
  'learner-suppression',
  'unpaid-consents',
].map((name) => `app/(payload)/admin/_components/${name}.tsx`)
exports.mocks = {
  '@payloadcms/ui': `import React,{createContext,useContext} from 'react';
    export const FixtureContext=createContext({});
    export const useAuth=()=>({user:useContext(FixtureContext).user});
    export const useDocumentInfo=()=>({id:useContext(FixtureContext).id});
    export const useFormFields=selector=>selector([useContext(FixtureContext).fields]);`,
  'next/link': `import React from 'react'; export default function Link({children,...props}){return <a {...props}>{children}</a>}`,
}
exports.entry = `import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { FixtureContext } from '@payloadcms/ui'
import { LogoutButton } from './app/(learner)/_components/session-actions'
import { CopyEmailSet } from './app/(payload)/admin/_components/copy-email-set'
import { CourseEmailPreviewView } from './app/(payload)/admin/_components/course-email-preview'
import { EmailJobHeartbeatBanner } from './app/(payload)/admin/_components/email-job-heartbeat'
import { EmailPreview } from './app/(payload)/admin/_components/email-preview'
import {
  ConsentCell,
  GrowConnection,
  PaymentActions,
} from './app/(payload)/admin/_components/grow-admin'
import { LearnerSuppression } from './app/(payload)/admin/_components/learner-suppression'
import { UnpaidConsentsList } from './app/(payload)/admin/_components/unpaid-consents'
window.qa = { calls: [], rejectedCalls: [], scenario: 'normal' }
const preview = {
  key: 'sample',
  title: 'דוגמה',
  subject: 'דוגמה',
  trigger: 'enrollment',
  sendAt: null,
  origin: 'https://example.invalid',
  from: { name: 'דוגמה', email: 'sample@example.invalid' },
  replyTo: null,
  ctaUrl: null,
  unsubscribeUrl: 'https://example.invalid/never',
  html: '<html dir="rtl"><body><p>דוגמה בלבד</p></body></html>',
  text: 'טקסט לדוגמה',
}
window.fetch = async (url, options = {}) => {
  const method = options.method || 'GET'
  window.qa.calls.push({ url: String(url), method })
  const respond = (body, ok = true) => ({ ok, status: ok ? 200 : 503, json: async () => body })
  if (method !== 'GET' && !(url === '/admin/api/copy-course-emails-preview' && method === 'POST')) {
    window.qa.rejectedCalls.push({ url, method })
    throw Error('Forbidden fixture action')
  }
  if (url === '/admin/api/email-job-heartbeat') {
    if (window.qa.scenario === 'error') throw Error('Synthetic failure')
    return respond({ lastRun: null })
  }
  if (String(url).startsWith('/admin/api/email-course-preview'))
    return window.qa.scenario === 'error'
      ? respond({ message: 'שגיאת דוגמה', previews: [] }, false)
      : respond({
          status: 200,
          source: 'seed',
          courseTitle: 'דוגמה',
          origin: 'https://example.invalid',
          from: preview.from,
          previews: [preview],
        })
  if (String(url).startsWith('/admin/api/courses?'))
    return respond({ docs: [{ id: 2, title: 'יעד לדוגמה' }] })
  if (url === '/admin/api/copy-course-emails-preview')
    return respond({
      shiftDays: 1,
      planHash: 'synthetic',
      skipped: [],
      created: [
        {
          key: 'sample',
          title: 'דוגמה',
          trigger: 'enrollment',
          bodyMarked: true,
          error: 'שגיאת תאריך לדוגמה',
          oldSendAt: null,
          newSendAt: null,
          oldSendUntil: null,
          newSendUntil: null,
          oldNotBefore: null,
          newNotBefore: null,
        },
      ],
    })
  if (String(url).startsWith('/admin/api/email-suppression-lookup'))
    return respond({
      suppressed: true,
      row: { id: 1, email: 'sample@example.invalid', reason: 'complaint', note: 'דוגמה' },
    })
  if (String(url).startsWith('/admin/api/grow-admin?'))
    return respond({ connected: true, outcome: 'needs_review', paid: false })
  window.qa.rejectedCalls.push({ url, method })
  throw Error('Unexpected fixture request')
}
window.confirm = () => {
  throw Error('Confirmation forbidden in offline fixture')
}
const sender = { from: preview.from, replyTo: null, warnings: ['אזהרת דוגמה'] }
const fields = {
  email: { value: 'sample@example.invalid' },
  subject: { value: '[[בדיקה]]' },
  body: { value: '{{unknown}}' },
  ctaLabel: { value: '' },
  ctaUrl: { value: '' },
}
const admin = { role: 'admin', disabled: false, email: '' }
function Fixture() {
  const [scenario, setScenario] = useState('normal')
  window.qa.setScenario = (value) => {
    window.qa.scenario = value
    setScenario(value)
  }
  const value = {
    user:
      scenario === 'denied'
        ? { role: 'learner' }
        : scenario === 'disabled'
          ? { ...admin, disabled: true }
          : admin,
    id: 1,
    fields,
  }
  return (
    <FixtureContext.Provider value={value}>
      <div key={scenario}>
        <section data-fixture="logout"><LogoutButton /></section>
        <section data-fixture="heartbeat">
          <EmailJobHeartbeatBanner />
        </section>
        <section data-fixture="course">
          <CourseEmailPreviewView />
        </section>
        <section data-fixture="email">
          <EmailPreview sender={sender} testSend={{ enabled: true, extraRecipients: [] }} />
        </section>
        <FixtureContext.Provider value={{ ...value, id: null }}>
          <section data-fixture="unsaved">
            <EmailPreview sender={sender} testSend={{ enabled: true, extraRecipients: [] }} />
          </section>
        </FixtureContext.Provider>
        <section data-fixture="consent">
          <ConsentCell cellData="חסרה" />
          <ConsentCell cellData="לא ניתן לבדוק" />
          <ConsentCell cellData="קיימת" />
        </section>
        <section data-fixture="copy">
          <CopyEmailSet />
        </section>
        <section data-fixture="suppression">
          <LearnerSuppression />
        </section>
        <section data-fixture="grow">
          <GrowConnection />
          <PaymentActions />
        </section>
        <section data-fixture="unpaid">
          <UnpaidConsentsList
            rows={[
              {
                id: 1,
                name: 'דוגמה',
                email: 'sample@example.invalid',
                phone: '000',
                consentDate: '2026-01-01T10:00:00Z',
                course: 'דוגמה',
                marketingOptIn: 'לא',
              },
            ]}
            error="שגיאת דוגמה"
          />
        </section>
      </div>
    </FixtureContext.Provider>
  )
}
createRoot(document.getElementById('fixture')).render(<Fixture />)
`
