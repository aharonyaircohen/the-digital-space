# Phase 1 lifecycle acceptance

The Phase 1 PR implements `docs/CMS-ADMIN-ARCHITECTURE.md` decision 1. Kody/Chief
perform visual pixel acceptance on real staging PNGs after `kod-cms-p1-stg`.
This build job neither deploys nor changes live content. The engineer owns automated
disposable integration fixtures; the writer does not approve their own security gate.

## Real-user staging runner

Review `ops/qa/cms-phase1-staging.cjs` separately, then install that new runner in
`/srv/ops/qa/` alongside the existing masking/browser helpers. Supply a private JSON
manifest and role storage-state files from **disposable** fixtures only. Do not use
protected courses 1/2/3/17530/17532, user 4, real enrollments or coupons. The runner
requires each authenticated actor to be a matching disposable test user, rejects redirects,
allows only same-origin GET/HEAD/OPTIONS, blocks external contact/provider traffic
and production, takes masked screenshots at 390/1280 in light/dark RTL, and records
HTTP and geometry evidence. It does not assert pixel acceptance.

Example manifest (substitute synthetic fixture paths and private session files):

```json
{
  "origin": "https://course-hub-private-preview.onrender.com",
  "fixtureUserIds": {"admin": 900002, "enrolled": 900003},
  "sessions": {"admin": "/private/admin-state.json", "enrolled": "/private/enrolled-state.json"},
  "cases": [
    {"key": "active-page", "role": "public", "path": "/phase1-fixture", "status": 200},
    {"key": "archived-page", "role": "public", "path": "/phase1-archived-fixture", "status": 404},
    {"key": "archived-course-learner", "role": "enrolled", "path": "/learn/900001", "status": 200},
    {"key": "admin-course", "role": "admin", "path": "/admin/collections/courses/900001", "status": 200}
  ]
}
```

Invoke with `CMS_QA_MANIFEST=/private/fixtures.json CMS_QA_OUT=/private/shots
node /srv/ops/qa/cms-phase1-staging.cjs`. Keep manifests, session files and screenshots
outside Git. Output keys identify synthetic cases, never account names or addresses.

Before/after each disposable lifecycle transition, inspect as a real user:

1. Admin opens each protected collection and a document; delete/bulk-delete controls
   are unavailable. Archive metadata/actions fit RTL at 390px, remain keyboard
   operable, and reuse approved labels/translations. No palette or typography redesign.
2. Archive a disposable published site document. Its exact route becomes 404; public
   lists/search/navigation/sitemap omit it. Existing slug/ID and draft versions remain.
   Restore it; it stays draft until explicitly published. Observe with a signed-out
   fresh browser to exclude authenticated or shared-cache leakage.
3. Archive a disposable course. New catalog/checkout/interest/redemption entry closes;
   enrolled learner and authorized preview learner retain their existing permitted
   course/attachment/progress access. Restore without automatically reopening forms
   or assignments. Archive a lesson separately: that lesson is unpublished and its
   progress remains retained, while sibling lessons/course remain available.
4. Attempt archive of an upload referenced by a published document: reject and show
   references. Draft references remain. Archived media cannot be newly selected.
   Restore leaves media unlisted until deliberately reused.
5. Replace synthetic media bytes using a new object key. Confirm current document
   uses the new image/PDF and the former bytes/version references remain intact.
   Check direct delivery/cache policy; hiding a row does not revoke a public R2 URL.
6. Confirm disabled identities have no admin/learner/preview capabilities. Verify
   signed-out REST/direct ID reads omit archived editorial content and learner
   preview responses use private/no-store caching.

Record exact candidate SHA, actor roles, fixture identities, screenshot matrix,
keyboard/overflow results and Kody/Chief pixel verdict. Automated DB/API denial and
byte-retention regressions complement these steps. No live SQL deletion probes,
provider actions, email sends or bucket/lifecycle configuration changes are allowed.
