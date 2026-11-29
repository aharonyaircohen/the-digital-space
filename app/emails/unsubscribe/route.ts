import { getPayload } from 'payload'
import config from '@payload-config'
import { linkSecret } from '../../../emails/config'
import { verifyUnsubscribe } from '../../../emails/links'
import { escapeHtml } from '../../../emails/render'
import { unsubscribeEnrollment } from '../../../emails/worker'

const headers = {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer'}

function page(title: string, body: string, status = 200) {
  return new Response(`<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>` +
    `<body style="font-family:Arial,sans-serif;max-width:520px;margin:48px auto;padding:0 16px;line-height:1.7"><h1 style="font-size:22px">${escapeHtml(title)}</h1>${body}</body></html>`, {status, headers})
}

function verified(request: Request) {
  const secret = linkSecret()
  if (!secret) return {disabled: true as const}
  return {link: verifyUnsubscribe(secret, new URL(request.url).searchParams)}
}

// GET only confirms, so link scanners cannot unsubscribe anyone. POST applies it; mail clients
// use the same POST for RFC 8058 one-click unsubscribe.
export async function GET(request: Request) {
  const check = verified(request)
  if ('disabled' in check) return new Response('Not found', {status: 404})
  if (!check.link) return page('הקישור אינו תקין', '<p>אפשר לפנות אלינו ישירות ונסיר אותך.</p>', 400)
  const action = escapeHtml(new URL(request.url).pathname + new URL(request.url).search)
  return page('הסרה ממיילי הקורס', `<p>להפסיק לקבל מיילים על הקורס הזה? הגישה לקורס נשארת.</p>
    <form method="post" action="${action}"><button type="submit" style="padding:10px 20px;font-size:16px">כן, להסיר אותי</button></form>`)
}

export async function POST(request: Request) {
  const check = verified(request)
  if ('disabled' in check) return new Response('Not found', {status: 404})
  if (!check.link) return page('הקישור אינו תקין', '<p>אפשר לפנות אלינו ישירות ונסיר אותך.</p>', 400)
  try {
    const payload = await getPayload({config})
    await unsubscribeEnrollment(payload.db.pool, check.link.userId, check.link.courseId)
  } catch {
    return page('משהו השתבש', '<p>לא הצלחנו להסיר אותך כרגע. נסו שוב מאוחר יותר.</p>', 503)
  }
  return page('הוסרת ממיילי הקורס', '<p>לא נשלח לך יותר מייל על הקורס הזה. הגישה לקורס נשארת כרגיל.</p>')
}
