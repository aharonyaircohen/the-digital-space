# Separate Google owner-admin sign-in (release candidate; off by default)

The normal administrative entry is **/admin/login**, separate from learner
sign-in. Google admin sign-in is available only on the known tdspace Render
service when explicitly enabled, and uses the existing Google Web Client ID.
It verifies the fixed, previously verified Google issuer/subject and maps it
only to one already provisioned Payload admin principal. There is no admin
signup, no matching by email, and no modification to the learner, enrollment,
or shared operations admin. The owner receives no second password or inbox.

## Gate before activation

1. Run the disposable migration checks and the Chromium synthetic transport
   scenario; independently test the full Next/Payload admin UI including owner
   login, native admin recovery with the pilot flag off, upload/download, and
   both logout contexts before enabling for the owner.
2. In a separately authorized private operations step, pin the genuine
   previously verified Google subject and issuer. Create a distinct internal
   non-routable Payload admin principal with an unrecoverable random local
   password, set hidden `googleOwnerPrincipal=true` through trusted Local API,
   and record its numeric ID for the binding. Never use or alter the shared
   operations admin and never expose the subject in a message or log. No
   public REST operation can set the marker. This preprovisioning is not
   performed on startup or during login.
3. Before changing the existing Google Web OAuth client separately authorize
   the added exact redirect `https://tdspace.onrender.com/admin/auth/google/callback`.
   Keep the existing learner callback and exact JavaScript origin intact.
   No new identity service, secrets or API scopes are required.
4. Set `GOOGLE_ADMIN_OWNER_ISSUER=https://accounts.google.com`,
   `GOOGLE_ADMIN_OWNER_SUB`, `GOOGLE_ADMIN_PRINCIPAL_ID`, and a fresh
   `GOOGLE_ADMIN_SESSION_GENERATION` (16–64 URL-safe alphanumeric, _ or -);
   only then opt in with `GOOGLE_ADMIN_PILOT=1`. Do not touch learner variables.
   Review actual owner sign-in in a clean browser, then owner and learner in
   the same browser. Local tests contain synthetic identities only.

Browser admin cookie is Secure, HttpOnly, host-only, Path=/admin; the manager
uses /admin/api. The old /api remains a compatibility route for learner/native
auth but strips the admin Google cookies, even if supplied explicitly; learner
page authentication also strips them. The admin API still applies original
Payload collection permissions. Published/enrolled PDF links remain /api.
Google admin logout removes only the admin session, retaining learner sign-in.

## Rollback and recovery

With the pilot flag off (or missing config), the native Payload admin login UI
returns and no Google owner session is accepted. No public recovery password
bypass is added to the Google UI. Set `GOOGLE_ADMIN_PILOT=0` and rotate only the
admin session generation for rollback; verify the running revision and use a
separate browser profile for the existing native ops session. Never reuse an
admin generation. The DB migration is additive; do not down-migrate live data.
If application rollback is needed, restore the exact previous revision, not
the database.

## Local reproduction

With dependencies from the repository lockfile, set `PG_BIN` to the local
PostgreSQL binaries (and optional `PG_SHARE` for an extracted package); the runner
creates and deletes a dedicated disposable loopback database:
```sh
bash tests/run-google-owner-admin.sh
OWNER_ADMIN_CHROMIUM_PROOF=1 bash tests/run-google-owner-admin.sh
```
Chromium prerequisites are described in the learner hydration runbook. The
Chromium test uses a local synthetic provider/page and real auth handlers +
Payload/PG; it verifies browser cookies and separate role/logout, but does not
substitute for actual Google, the full Next/Payload login screen, or final
staging smoke. No real provider request.
