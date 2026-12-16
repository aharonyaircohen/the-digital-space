# Site architecture

The site is a Payload-managed system. Public page copy lives in the database; React implements reusable presentation, never individual marketing pages.

## Information architecture and permanent URLs

`/` is the general home; `/courses` is the public catalog; `/courses/masa-banishima` remains the existing journey and registration flow. `/water`, `/systems`, `/systems/manual-ro-vortex`, and future content pages belong to the public site. `/learn` (הקורסים שלי) and `/account` remain authenticated. Existing legal routes are linked when present; no invented legal documents. Reserved auth, API, admin and learner paths cannot be claimed by content editors.

## Content and admin

Pages have a unique permanent path, SEO title/description/social image, and ordered fixed section types: hero, cards, steps, stats, faq, cta, richText. Each section owns its heading, text, links and optional image; statistics carry explicit before/after values and a source note. Payload supplies authenticated admin editing, section ordering and versioned draft/publish. Only published documents are publicly readable; draft saves never replace live content.

Reuse `courses`, its existing publication state and media relationship: add optional public catalog fields without changing existing rows or enrollment semantics. Catalog display (`hidden`, `open`, `comingSoon`) is an explicit marketing publication control independent of Course/lesson release; only its public metadata projection is exposed. Systems are separately editable resources, optionally linked to a Page. Menu documents own ordered links and draft/publish independently. Existing Media stays available for protected course assets; public marketing images initially use credited, allowlisted image URLs. A public Media library can follow later without exposing protected uploads.

## Rendering and design

A shared renderer maps the seven section types to accessible RTL components using the portal brand tokens. Layouts support 375px and desktop, both themes, keyboard access and reduced motion. All public labels, form copy and footer links are content data. Content is validated at publication, including safe internal links and image URLs.

## Routing and SEO

Explicit existing application routes take precedence over a DB content catch-all. Public queries filter published documents; metadata and a dynamic sitemap use the same source. Preserve existing journey URL and registration behavior. Audit root assumptions across auth, coupons, navigation, surveys, unsubscribe, sharing and analytics. Preserve known legacy journey entry URLs/query links with deterministic redirects; a bare `/` is now home. Email templates remain frozen; unresolved root-only email links are reported explicitly.

## Delivery and safety

First PR: content models, additive migrations, admin lifecycle and validation. Review CLEAN, pass CI/gate, merge to develop and deploy staging before the next PR. Second PR: renderer, DB menu, single staging-only seed, home/water content and route/visual QA. Add meaningful lifecycle/access/route tests and QA-runner steps. Migrations never update course, user or enrollment rows. Seed only newly owned content documents, never overwrite editor changes. Production/main, email delivery, protected courses/users and existing enrollments are outside this work.

The manual system article is stored in `SiteSystems.article` and uses the same
native versioned draft/publish lifecycle. Its narrow Markdown parser renders
headings, paragraphs, ordered/unordered lists and validated HTTPS links through
React; editor HTML is never executed. The single site seed imports the original
source only for initial content and fills a missing published manual body while
preserving nonempty edits and pending drafts. The public route reads published
System data and metadata; it has no file-content fallback. The journey body uses the dedicated `SiteJourneys.copy` JSON text dictionary,
with native admin editing and versioned draft/publish. Its fixed React layout
owns markup and registration conditions; public requests read only published
CMS copy, with no legacy-file fallback. The single staging seed creates it once
and preserves subsequent edits and drafts. `landing/legacy/masa-banishima.tsx.txt`
keeps the original source unchanged for character-for-character regression tests.
The Chief's 15 December exception allows only exact approved legacy text in its
original field; changed fields still pass the normal restricted-copy validator.
Shared payment/configuration and frozen email copy in `landing/site.ts` retain
their existing consumers; the journey's displayed price is seeded into CMS.

The public brand footer is one icon-only navigation block (Instagram, Facebook,
email and WhatsApp), with Hebrew aria-labels and 44px keyboard targets. It is
shared with the learner footer, retaining existing learner safety copy.
`ops/qa/brand-footer.cjs` verifies all four destinations, keyboard access, zero
axe violations and 390/1280 light/dark screenshots without external clicks.
The catalog QA uses authenticated header navigation instead of footer text links.
