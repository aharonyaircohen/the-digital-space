'use client'

import { useFormFields } from '@payloadcms/ui'
import { replyToWarning, type SenderSettings } from '../../../../emails/config'
import { contentProblems, renderEmail, sampleVars } from '../../../../emails/render'

function text(value: unknown) {
  return typeof value === 'string' ? value : ''
}

export function EmailPreview({sender}: {sender: SenderSettings}) {
  const subject = useFormFields(([fields]) => text(fields.subject?.value))
  const body = useFormFields(([fields]) => text(fields.body?.value))
  const ctaLabel = useFormFields(([fields]) => text(fields.ctaLabel?.value))
  const ctaUrl = useFormFields(([fields]) => text(fields.ctaUrl?.value))
  const content = {subject, body, ctaLabel, ctaUrl}
  const rendered = renderEmail(content, sampleVars())
  const problems = contentProblems(content)
  return (
    <div className="field-type" style={{marginTop: 24}}>
      <h3 style={{margin: '0 0 8px'}}>תצוגה מקדימה</h3>
      <p style={{margin: '0 0 8px', color: '#666'}}>עם נתוני דוגמה. נושא: <strong>{rendered.subject || '—'}</strong></p>
      <p dir="ltr" style={{margin: '0 0 8px', color: '#666', textAlign: 'right'}}>
        from: {sender.from.name} &lt;{sender.from.email}&gt; · reply-to: {sender.replyTo ?? 'none'}
      </p>
      {sender.warnings.length > 0 && (
        <ul role="note" style={{color: '#8a5a00', margin: '0 0 8px'}}>
          {!sender.replyTo && <li>אזהרה (לא חוסם אישור): לא הוגדרה כתובת להשבה, ותשובות יגיעו לכתובת השולח. אהרון צריך לבחור כתובת להשבה (המייל האישי שלו או תיבה בדומיין עם העברה) לפני שמפעילים שליחה.</li>}
          {sender.warnings.filter(warning => warning !== replyToWarning).map(warning => <li key={warning}>{warning}</li>)}
        </ul>
      )}
      {problems.length > 0 && (
        <ul role="status" style={{color: '#a33', margin: '0 0 8px'}}>
          {problems.map(problem => <li key={problem}>{problem}</li>)}
        </ul>
      )}
      <iframe title="תצוגה מקדימה של המייל" sandbox="" srcDoc={rendered.html}
        style={{width: '100%', minHeight: 480, border: '1px solid #ddd', borderRadius: 8, background: '#fff'}} />
    </div>
  )
}
