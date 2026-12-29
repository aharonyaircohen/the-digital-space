import { emailColors } from './color-tokens.ts'
import { escapeHtml, emphasisHtml, parseEmphasis, plainEmphasisText } from '../shared/emphasis.ts'
export { escapeHtml }

// Pure rendering shared by the outbox job and the admin preview. No Node imports.
export const placeholders = ['firstName', 'courseTitle', 'courseUrl', 'unsubscribeUrl'] as const
export type Placeholder = typeof placeholders[number]
export type EmailVars = Record<Placeholder, string>
export type EmailContent = {subject: string; body: string; ctaLabel?: string | null; ctaUrl?: string | null}
export type RenderedEmail = {subject: string; html: string; text: string}

// Editors mark copy that still needs input with [[...]].
export const missingMarker = /\[\[[^\]]*\]\]/

// Names imported without a value fall back to the email address; never greet with that.
export function firstName(name: string | null | undefined) {
  const first = (name ?? '').trim().split(/\s+/)[0] ?? ''
  return first.includes('@') ? '' : first
}

// An empty field before punctuation leaves "היי ," behind; tidy it to "היי,".
function tidy(text: string) {
  return text.replace(/[ \t]+([,.!?:;])/g, '$1')
}

export function unknownPlaceholders(text: string) {
  const found = [...text.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map(match => match[1])
  return [...new Set(found.filter(name => !(placeholders as readonly string[]).includes(name)))]
}

export function fill(text: string, vars: EmailVars) {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (all, name: string) =>
    (placeholders as readonly string[]).includes(name) ? vars[name as Placeholder] : all)
}

export function safeUrl(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

const urlPattern = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g

function paragraphsHtml(text: string) {
  return text.split(/\n\s*\n/).map(part => part.trim()).filter(Boolean).map(part => {
    const html = parseEmphasis(part).map(segment => {
      const linked = escapeHtml(segment.text).replace(urlPattern, url =>
        `<a href="${url}" style="color:${emailColors.link}">${url}</a>`).replace(/\n/g, '<br>')
      return segment.emphasis ? `<span style="font-weight:600">${linked}</span>` : linked
    }).join('')
    return `<p style="margin:0 0 16px;line-height:1.7">${html}</p>`
  }).join('')
}

export function renderEmail(content: EmailContent, vars: EmailVars): RenderedEmail {
  const subject = plainEmphasisText(tidy(fill(content.subject, vars)).replace(/\s+/g, ' ').trim())
  const body = tidy(fill(content.body, vars))
  const label = content.ctaLabel?.trim() ? plainEmphasisText(fill(content.ctaLabel, vars).trim()) : ''
  const target = content.ctaUrl?.trim() ? safeUrl(fill(content.ctaUrl.trim(), vars)) : null
  const labelHtml = content.ctaLabel ? emphasisHtml(fill(content.ctaLabel, vars).trim()) : ''
  const footerText = `קיבלת את המייל הזה כי נרשמת ל${plainEmphasisText(vars.courseTitle)}. להפסקת המיילים מהקורס: ${vars.unsubscribeUrl}`
  const cta = label && target
    ? `<p style="margin:24px 0"><a href="${escapeHtml(target)}" style="background:${emailColors.button};color:${emailColors.onButton};padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block">${labelHtml}</a></p>`
    : ''
  const html = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>` +
    `<body style="margin:0;padding:0;background:${emailColors.background}"><div dir="rtl" style="max-width:600px;margin:0 auto;padding:24px;font-family:Arial,Helvetica,sans-serif;font-size:16px;color:${emailColors.text};text-align:right;background:${emailColors.surface}">` +
    paragraphsHtml(body) + cta +
    `<hr style="border:none;border-top:1px solid ${emailColors.divider};margin:32px 0 16px"><p style="font-size:12px;color:${emailColors.muted};line-height:1.6;margin:0">קיבלת את המייל הזה כי נרשמת ל${emphasisHtml(vars.courseTitle)}. ` +
    `<a href="${escapeHtml(vars.unsubscribeUrl)}" style="color:${emailColors.muted}">להפסקת המיילים מהקורס</a></p></div></body></html>`
  const text = [plainEmphasisText(body).trim(), label && target ? `${label}: ${target}` : '', '--', footerText].filter(Boolean).join('\n\n')
  return {subject, html, text}
}

export function sampleVars(courseTitle = 'קורס לדוגמה'): EmailVars {
  return {firstName: 'נועה', courseTitle, courseUrl: 'https://example.invalid/learn/1', unsubscribeUrl: 'https://example.invalid/emails/unsubscribe'}
}

// Problems that block approving a template; empty when the copy is complete.
export function contentProblems(content: EmailContent) {
  const problems: string[] = []
  const all = [content.subject, content.body, content.ctaLabel ?? '', content.ctaUrl ?? ''].join('\n')
  if (!content.subject?.trim()) problems.push('חסרה שורת נושא.')
  if (!content.body?.trim()) problems.push('חסר תוכן.')
  if (missingMarker.test(all)) problems.push('יש בתוכן סימון [[...]] של פרט חסר.')
  const unknown = unknownPlaceholders(all)
  if (unknown.length) problems.push('שדות לא מוכרים: ' + unknown.join(', '))
  if (Boolean(content.ctaLabel?.trim()) !== Boolean(content.ctaUrl?.trim())) problems.push('לכפתור צריך גם טקסט וגם קישור.')
  if (content.ctaUrl?.trim() && !safeUrl(fill(content.ctaUrl.trim(), sampleVars()))) problems.push('קישור הכפתור אינו תקין.')
  return problems
}
