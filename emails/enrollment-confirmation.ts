import { emailColors } from './color-tokens.ts'
import { courseUrl } from './links.ts'
import {
  enrollmentConfirmationBody,
  enrollmentConfirmationSubject,
} from './policy.ts'
import { escapeHtml, firstName as firstNameOf } from './render.ts'
import type { RenderedEmail } from './render.ts'

const urlPattern = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'\"])/g

function paragraphsHtml(text: string) {
  return text.split(/\n\s*\n/).map(part => part.trim()).filter(Boolean).map(part => {
    const linked = escapeHtml(part)
      .replace(urlPattern, url => `<a dir="ltr" href="${url}" style="unicode-bidi:isolate;overflow-wrap:anywhere;color:${emailColors.link}">${url}</a>`)
      .replace(/\n/g, '<br>')
    return `<p style="margin:0 0 16px;line-height:1.7">${linked}</p>`
  }).join('')
}

export function approvedEnrollmentConfirmationBody(firstName: string | null | undefined, portalLink: string) {
  const greeting = firstNameOf(firstName)
  const greetingLine = greeting ? `היי ${greeting},` : 'היי,'
  return enrollmentConfirmationBody
    .replace('היי {{firstName}},', greetingLine)
    .replaceAll('{{portalLink}}', portalLink)
}

export function renderEnrollmentConfirmation(input: {
  firstName?: string | null
  origin: string
  courseId: number
}): RenderedEmail {
  const portalLink = courseUrl(input.origin, input.courseId)
  const body = approvedEnrollmentConfirmationBody(input.firstName, portalLink)
  const paragraphHtml = paragraphsHtml(body)
  const html = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(enrollmentConfirmationSubject)}</title></head>` +
    `<body style="margin:0;padding:0;background:${emailColors.background}"><div dir="rtl" style="max-width:600px;margin:0 auto;padding:24px;font-family:Arial,Helvetica,sans-serif;font-size:16px;color:${emailColors.text};text-align:right;overflow-wrap:anywhere;background:${emailColors.surface}">` +
    paragraphHtml + '</div></body></html>'
  return {subject: enrollmentConfirmationSubject, html, text: body}
}
