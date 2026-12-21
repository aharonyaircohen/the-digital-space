import {socialMetadataHTML} from '../../../site/seo.ts'
import { emailPageTokens } from '../../email-page-tokens.generated.ts'
import { escapeHtml } from '../../../emails/render.ts'
import { themePrePaintScript } from '../../_theme/persistence.ts'
import { authCopy, coursePageHref, helpEmail, helpMailto } from '../../(learner)/_components/auth-notices.ts'
import { unsubscribeCopy, unsubscribeCourseName, unsubscribeMarkSrc, unsubscribeSafetyLine, unsubscribeHelpLabel } from './copy.ts'

export const unsubscribeHeaders = {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer'}

// Generated shared root/fonts are bundled as a string for Node SSR and standalone
// deployments. The page's explicit/automatic theme cascade remains local.
const unsubscribeStyles = `${emailPageTokens}
:root{color-scheme:dark}
[data-dark]{color-scheme:dark}
[data-light]{color-scheme:light;--night:var(--paper);--night-2:var(--paper-2);--night-3:var(--paper);--on-night:var(--ink);--on-night-muted:var(--ink-muted);--line:var(--line-paper);--dark:var(--paper-2);--darker:var(--paper);--soft:var(--ink-muted);--pale:var(--ink);--water:var(--water-on-paper);--focus:var(--focus-on-paper);--focus-on-shell:var(--focus-on-paper);--tds-focus-ring:var(--focus-on-paper);--accent-text:var(--link-accent-paper);--link-accent:var(--link-accent-paper)}
@media (prefers-color-scheme:light){:root:not([data-light]):not([data-dark]){color-scheme:light;--night:var(--paper);--night-2:var(--paper-2);--night-3:var(--paper);--on-night:var(--ink);--on-night-muted:var(--ink-muted);--line:var(--line-paper);--dark:var(--paper-2);--darker:var(--paper);--soft:var(--ink-muted);--pale:var(--ink);--water:var(--water-on-paper);--focus:var(--focus-on-paper);--focus-on-shell:var(--focus-on-paper);--tds-focus-ring:var(--focus-on-paper);--accent-text:var(--link-accent-paper);--link-accent:var(--link-accent-paper)}
:root:not([data-light]):not([data-dark]) a,:root:not([data-light]):not([data-dark]) .help a{color:var(--link-accent)}
:root:not([data-light]):not([data-dark]) a:hover,:root:not([data-light]):not([data-dark]) .help a:hover{color:var(--ink)}
:root:not([data-light]):not([data-dark]) :focus-visible{outline-color:var(--focus-on-paper)}
:root:not([data-light]):not([data-dark]) .brand, :root:not([data-light]):not([data-dark]) .brand:hover{color:var(--on-night)}
:root:not([data-light]):not([data-dark]) .button.secondary{color:var(--link-accent);border-color:var(--link-accent)}
:root:not([data-light]):not([data-dark]) .button.secondary:hover{background:var(--gold);color:var(--on-gold);border-color:var(--gold)}}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;background:var(--night);color:var(--on-night);font:400 var(--fs-body)/var(--lh-body) var(--font-body);-webkit-font-smoothing:antialiased}
h1,h2,h3,p,a,small,header,footer{margin:0}
h1,h2,h3{text-wrap:balance}
p{text-wrap:pretty}
a{color:var(--gold);text-decoration:underline;text-underline-offset:.2em}
a:hover{color:var(--on-night)}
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
.button:hover{background:var(--unsubscribe-button-hover)}
.button.secondary{background:transparent;color:var(--gold);border-color:var(--unsubscribe-button-outline)}
.button.secondary:hover{background:var(--gold);color:var(--night)}
.form{margin-block-start:var(--s-5)}
.help{margin-block-start:var(--s-4);font-size:var(--fs-small);color:var(--on-night-muted)}
.help a{color:var(--gold)}
.footer{background:var(--night-3);border-block-start:1px solid var(--line);padding-block:1.5rem}
.footer .frame{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.7rem 1.25rem}
.footer small{color:var(--on-night-muted)}
[data-light] a,[data-light] .help a{color:var(--link-accent)}
[data-light] a:hover,[data-light] .help a:hover{color:var(--ink)}
[data-light] :focus-visible{outline-color:var(--focus-on-paper)}
[data-light] .brand{color:var(--ink)}
[data-light] .brand:hover{color:var(--ink)}
[data-light] .button.secondary{color:var(--link-accent);border-color:var(--link-accent)}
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
  const html = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="build-sha" content="${escapeHtml(process.env.NEXT_PUBLIC_BUILD_SHA || '')}"><script>${themePrePaintScript}</script><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title>${socialMetadataHTML({path:"/emails/unsubscribe",title:unsubscribeCopy.confirmTitle,description:unsubscribeCopy.confirmBody,robots:{index:false,follow:false}})}<style>${unsubscribeStyles}</style></head><body>` +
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
