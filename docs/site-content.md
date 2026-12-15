# Editable public site

Pages, menus and systems are managed in Payload admin. In **עמודי האתר**, add ordered sections, edit the copy and SEO fields, save a draft with **שמור טיוטה**, then publish with **פרסם שינויים**. Saving a draft leaves the public document unchanged. Version history is restricted to active admins. Page paths are permanent; a changed path requires an explicit redirect change first. The existing Courses collection keeps its established state/publish checks; optional catalog fields opt a published course into the public metadata projection without exposing lesson or payment fields.

The home, water and initial catalog are seeded from `site/seed.ts` on staging startup, after migrations. The seed checks for existing paths/menu keys and never overwrites an editor's work. It refuses production. Public copy, image URLs/alt/credits, form labels/consent/feedback, navigation and footer are stored in the CMS; source files only implement presentation. Photographic attribution is recorded in [site-image-credits.md](site-image-credits.md).

The primary menu powers both the rich public pages and existing portal public navigation. The footer menu provides the full public/learner links. There are no existing terms/privacy routes in this repository; no legal text or destinations have been invented.

Updates reuse `course-interest` and its attempt table/locks/rate limit. The record has source `site_updates`, topic slug `site-space` or `site-water`, the consent wording displayed in the published section and its wording version. There is no course relationship, user, enrollment, integration event or email job. Sending remains disabled. The endpoint bounds multipart/urlencoded bodies including chunked requests, rejects foreign origins, requires consent, and returns generic feedback without personal data in the URL.

Public pages always query published documents without access overrides. SSR metadata and the dynamic sitemap read the same content. Catalog additions read only opted-in published Courses through the shared visibility predicate and a small catalog-field projection. The initial editorial course cards are CMS sections so existing protected course rows do not need to be updated. Staging/local retain noindex; production robots advertises the sitemap.

The journey's permanent URL remains `/courses/masa-banishima`; registration, login/OAuth, coupons, surveys and unsubscribe routes retain their established destinations. The root was already a minimal general home in PR263. A client bridge preserves known historical root fragment links to the journey, including `/#details`; new home anchors are disjoint. Fragments are not sent to servers, so this compatibility is necessarily a client route alias rather than an HTTP 301. No other old URL was changed in this delivery. Email templates are frozen. Remote Brevo templates remain unaudited; historical bare-origin email URLs cannot distinguish home from journey and remain an explicit follow-up.

## Verification

The existing disposable PostgreSQL smoke runner exercises the foundation migration round trip before seeding, then loads pages using actual CMS records. `tests/site-content-db.ts` checks seed idempotency, editor preservation, interest evidence/consent and byte-identical existing course/user/enrollment rows. Unit tests enforce the exact eight result pairs and forbidden expressions.

Run the UI gate using Node 24, Playwright and axe, against an owned loopback proof server or the exact staging origin:

```sh
SITE_BASE_URL=https://course-hub-private-preview.onrender.com \
SITE_SOURCE=/path/to/reviewed/checkout SITE_SHOTS=/absolute/job/shots \
PLAYWRIGHT_CORE=/srv/ops/qa/node_modules/playwright \
PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers AXE_PATH=/path/to/axe.min.js \
timeout 600 node /srv/ops/qa/site-content.cjs
```

This checks all new pages at 375/390/1280 in light/dark, exact results, RTL, overflow, images, rendered forbidden expressions, canonical/sitemap, FAQ and legacy links; captures every section at 375/1280; and requires zero serious/critical axe findings. Staging is read-only. Optional loopback-only `SITE_CREDENTIALS` enables actual native-admin draft/publish and signup fixture checks. The existing `portal-navigation.cjs --baseline` compares eight historical routes independently; its public-page mode now covers the unchanged systems pages, while the new rich pages belong to this gate.
