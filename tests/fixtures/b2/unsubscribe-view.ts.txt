import { escapeHtml } from '../../../emails/render.ts'
import { themePrePaintScript } from '../../_theme/persistence.ts'
import { authCopy, coursePageHref, helpEmail, helpMailto } from '../../(learner)/_components/auth-notices.ts'
import { unsubscribeCopy, unsubscribeCourseName, unsubscribeMarkSrc, unsubscribeSafetyLine, unsubscribeHelpLabel } from './copy.ts'

export const unsubscribeHeaders = {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer'}

// Self-hosted type and tokens for the branded /emails/unsubscribe page. Token values mirror
// app/tokens.css and the landing chrome; colors, type, spacing and radius come from var(--...).
const unsubscribeStyles = `@font-face{font-family:JourneySerif;src:url(/courses/masa-banishima/fonts/journey-serif.woff2) format('woff2');font-display:swap;font-weight:500 700;unicode-range:U+0590-05FF,U+200C-2010,U+20AA,U+25CC,U+FB1D-FB4F}
@font-face{font-family:JourneySerif;src:url(/courses/masa-banishima/fonts/journey-serif-latin.woff2) format('woff2');font-display:swap;font-weight:500 700;unicode-range:U+0020-007E,U+00A0-00FF,U+2010-2027,U+2030-205E,U+20AA,U+20AC}
@font-face{font-family:JourneySans;src:url(/courses/masa-banishima/fonts/journey-sans.woff2) format('woff2');font-display:swap;font-weight:400 700;unicode-range:U+0590-05FF,U+200C-2010,U+20AA,U+25CC,U+FB1D-FB4F}
@font-face{font-family:JourneySans;src:url(/courses/masa-banishima/fonts/journey-sans-latin.woff2) format('woff2');font-display:swap;font-weight:400 700;unicode-range:U+0020-007E,U+00A0-00FF,U+2010-2027,U+2030-205E,U+20AA,U+20AC}
:root{color-scheme:dark;--night:#101b18;--night-2:#1a2924;--night-3:#0b1511;--on-night:#f6eddc;--on-night-muted:#b9c7b9;--line:rgba(195,218,201,.18);--paper:#efe9db;--paper-2:#f7f2e7;--ink:#182b24;--ink-muted:#4d625a;--line-paper:#dcd4c2;--line-paper-ui:#766e5f;--gold:#f1b875;--on-gold:#1a140a;--water:#9dbba7;--green:#395c4d;--terra:#8c482b;--accent-text:var(--gold);--link-accent:var(--gold);--focus:#f1b875;--focus-on-paper:#8c482b;--focus-on-shell:var(--gold);--tds-focus-ring:var(--focus);--font-heading:JourneySerif,"Frank Ruhl Libre",Georgia,serif;--font-body:JourneySans,"Heebo","Assistant","Segoe UI",sans-serif;--fs-display:clamp(2.4rem,6vw,4.2rem);--fs-h1:clamp(2rem,4vw,3rem);--fs-h2:clamp(1.6rem,3vw,2.2rem);--fs-h3:1.25rem;--fs-body:1.0625rem;--fs-small:.875rem;--fs-eyebrow:.8rem;--lh-heading:1.15;--lh-body:1.75;--s-1:4px;--s-2:8px;--s-3:12px;--s-4:16px;--s-5:24px;--s-6:32px;--s-7:48px;--s-8:64px;--s-9:96px;--section-pad:clamp(56px,8vw,104px);--frame:1120px;--reading:68ch;--header-h:64px;--header-h-shrunk:56px;--r-sm:8px;--r-md:16px;--r-lg:24px;--r-pill:999px;--sh-header:0 10px 30px -18px rgba(0,0,0,.5);--sh-card:0 24px 60px -28px rgba(0,0,0,.55);--sh-gold:0 18px 50px -24px rgba(241,184,117,.45);--ease:cubic-bezier(.2,.7,.2,1);--t-fast:200ms;--t-med:350ms}
[data-dark]{color-scheme:dark}
[data-light]{color-scheme:light;--night:var(--paper);--night-2:var(--paper-2);--night-3:var(--paper);--on-night:var(--ink);--on-night-muted:var(--ink-muted);--line:var(--line-paper);--dark:var(--paper-2);--darker:var(--paper);--soft:var(--ink-muted);--pale:var(--ink);--water:var(--green);--focus:var(--focus-on-paper);--focus-on-shell:var(--focus-on-paper);--tds-focus-ring:var(--focus-on-paper);--accent-text:var(--terra);--link-accent:var(--terra)}
@media (prefers-color-scheme:light){:root:not([data-light]):not([data-dark]){color-scheme:light;--night:var(--paper);--night-2:var(--paper-2);--night-3:var(--paper);--on-night:var(--ink);--on-night-muted:var(--ink-muted);--line:var(--line-paper);--dark:var(--paper-2);--darker:var(--paper);--soft:var(--ink-muted);--pale:var(--ink);--water:var(--green);--focus:var(--focus-on-paper);--focus-on-shell:var(--focus-on-paper);--tds-focus-ring:var(--focus-on-paper);--accent-text:var(--terra);--link-accent:var(--terra)}
:root:not([data-light]):not([data-dark]) a,:root:not([data-light]):not([data-dark]) .help a{color:var(--terra)}
:root:not([data-light]):not([data-dark]) a:hover,:root:not([data-light]):not([data-dark]) .help a:hover{color:var(--ink)}
:root:not([data-light]):not([data-dark]) :focus-visible{outline-color:var(--focus-on-paper)}
:root:not([data-light]):not([data-dark]) .brand, :root:not([data-light]):not([data-dark]) .brand:hover{color:var(--on-night)}
:root:not([data-light]):not([data-dark]) .button.secondary{color:var(--terra);border-color:var(--terra)}
:root:not([data-light]):not([data-dark]) .button.secondary:hover{background:var(--gold);color:var(--on-gold);border-color:var(--gold)}}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;background:var(--night);color:var(--on-night);font:400 var(--fs-body)/var(--lh-body) var(--font-body);-webkit-font-smoothing:antialiased}
h1,h2,h3,p,a,small,header,footer{margin:0}
h1,h2,h3{text-wrap:balance}
p{text-wrap:pretty}
a{color:var(--gold);text-decoration:underline;text-underline-offset:.2em}
a:hover{color:var(--terra)}
:focus-visible{outline:2px solid var(--gold);outline-offset:5px;border-radius:4px}
.frame{width:min(var(--frame),calc(100% - clamp(2.2rem,9vw,9rem)));margin-inline:auto}
.mast{position:sticky;top:0;z-index:8;background:var(--night);border-block-end:1px solid var(--line);min-height:var(--header-h)}
.mast-inner{display:flex;align-items:center;justify-content:space-between;gap:var(--s-3);min-height:var(--header-h)}
.brand,.brand:hover{display:inline-flex;align-items:center;gap:.65rem;white-space:nowrap;font:700 var(--fs-small)/1 var(--font-body);letter-spacing:-.015em;color:var(--on-night)}
.brand img{flex:none;width:38px;height:38px}
.main{padding-block:var(--s-7)}
.card{max-width:var(--reading);padding:var(--s-5);border:1px solid var(--line);border-radius:var(--r-lg);background:var(--night-2);box-shadow:var(--sh-card);text-align:right}
.card h1{font:500 var(--fs-h1)/var(--lh-heading) var(--font-heading);letter-spacing:-.035em;margin-block-end:var(--s-4);color:var(--on-night)}
.card .lead{color:var(--on-night-muted);font-size:var(--fs-body);line-height:var(--lh-body);margin-block-end:var(--s-5);max-width:var(--reading)}
.button{display:inline-flex;align-items:center;justify-content:center;gap:.5rem;min-height:52px;border-radius:var(--r-pill);border:1px solid transparent;padding:.75rem 1.75rem;font:700 var(--fs-body)/1 var(--font-body);background:var(--gold);color:var(--on-gold);text-decoration:none;cursor:pointer}
.button.primary{background:var(--gold);color:var(--on-gold)}
.button:hover{background:#f6d09c}
.button.secondary{background:transparent;color:var(--gold);border-color:#a57c56}
.button.secondary:hover{background:var(--gold);color:var(--night)}
.form{margin-block-start:var(--s-5)}
.help{margin-block-start:var(--s-4);font-size:var(--fs-small);color:var(--on-night-muted)}
.help a{color:var(--gold)}
.footer{background:var(--night-3);border-block-start:1px solid var(--line);padding-block:1.5rem}
.footer .frame{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.7rem 1.25rem}
.footer small{color:var(--on-night-muted)}
[data-light] a,[data-light] .help a{color:var(--terra)}
[data-light] a:hover,[data-light] .help a:hover{color:var(--ink)}
[data-light] :focus-visible{outline-color:var(--focus-on-paper)}
[data-light] .brand{color:var(--ink)}
[data-light] .brand:hover{color:var(--ink)}
[data-light] .button.secondary{color:var(--terra);border-color:var(--terra)}
[data-light] .button.secondary:hover{background:var(--gold);color:var(--on-gold);border-color:var(--gold)}
[data-light] .card{background:var(--paper-2);border-color:var(--line-paper);color:var(--ink);box-shadow:none}
[data-light] .card h1{color:var(--ink)}
[data-light] .card .lead{color:var(--ink-muted)}
[data-light] .help{color:var(--ink-muted)}
[data-light] .footer{background:var(--paper);border-color:var(--line-paper)}
[data-light] .footer small{color:var(--ink-muted)}
@media (max-width:620px){.main{padding-block:var(--s-5)}}`

const helpLine = `<p class="help">${escapeHtml(unsubscribeHelpLabel)} <a href="${helpMailto}">${escapeHtml(helpEmail)}</a></p>`
const backToCourseLink = `<a class="button secondary" href="${coursePageHref}">${escapeHtml(authCopy.backToCourse)}</a>`

type UnsubscribePageInput = {title: string; lead: string; content?: string; status?: number}

export function unsubscribePageResponse({title, lead, content = '', status = 200}: UnsubscribePageInput): Response {
  const html = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><script>${themePrePaintScript}</script><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><style>${unsubscribeStyles}</style></head><body>` +
    `<header class="mast"><div class="frame mast-inner"><a class="brand" href="${coursePageHref}"><img src="${unsubscribeMarkSrc}" width="38" height="38" alt="" />${escapeHtml(unsubscribeCourseName)}</a></div></header>` +
    `<main id="main"><section class="card frame"><h1>${escapeHtml(title)}</h1><p class="lead">${escapeHtml(lead)}</p>${content}${helpLine}${backToCourseLink}</section></main>` +
    `<footer class="footer"><div class="frame"><a class="brand" href="${coursePageHref}"><img src="${unsubscribeMarkSrc}" width="30" height="30" alt="" />${escapeHtml(unsubscribeCourseName)}</a><small>${escapeHtml(unsubscribeSafetyLine)}</small></div></footer>` +
    `</body></html>`
  return new Response(html, {status, headers: unsubscribeHeaders})
}

export function notFoundResponse(): Response {
  // No link secret configured: plain text, no branding. Scanner and ops contract.
  return new Response('Not found', {status: 404})
}

export function invalidResponse(): Response {
  return unsubscribePageResponse({title: unsubscribeCopy.invalidTitle, lead: unsubscribeCopy.invalidBody, status: 400})
}

export function confirmResponse(action: string): Response {
  const content = `<form class="form" method="post" action="${escapeHtml(action)}"><button class="button primary" type="submit">${escapeHtml(unsubscribeCopy.confirmButton)}</button></form>`
  return unsubscribePageResponse({title: unsubscribeCopy.confirmTitle, lead: unsubscribeCopy.confirmBody, content, status: 200})
}

export function successResponse(): Response {
  return unsubscribePageResponse({title: unsubscribeCopy.successTitle, lead: unsubscribeCopy.successBody, status: 200})
}

export function alreadyResponse(): Response {
  return unsubscribePageResponse({title: unsubscribeCopy.alreadyTitle, lead: unsubscribeCopy.alreadyBody, status: 200})
}

export function errorResponse(): Response {
  return unsubscribePageResponse({title: unsubscribeCopy.errorTitle, lead: unsubscribeCopy.errorBody, status: 503})
}

export function unsubscribeResultResponse(removed: boolean): Response {
  return removed ? successResponse() : alreadyResponse()
}
