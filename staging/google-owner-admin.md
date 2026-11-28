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
2. **Positively pin the source learner.** Have the owner sign in to the ordinary
   learner route using the already approved Google account. In that same
   authenticated browser, the trusted operator may check GET /api/users/me:
   ensure role is learner, strategy is google-learner-session (not native or
   another person), and capture only its exact numeric user ID after the owner
   confirms the session is theirs. Independently corroborate the exact
   owner-approved Google account address against the authenticated learner row
   (for example, use the separately verified single pilot tester address).
   Do not forward the raw API response, cookie or token, and do not log or
   message the address. Do not use email as a lookup or as sole authority.
3. In a separately approved Render change, keep `GOOGLE_ADMIN_PILOT=0`, set
   `GOOGLE_ADMIN_PROVISION_ON_START=1`,
   `GOOGLE_ADMIN_PROVISION_LEARNER_ID=<confirmed numeric ID>` and
   `GOOGLE_ADMIN_PROVISION_EXPECTED_EMAIL=<independently corroborated exact address>`
   privately on the exact tdspace service only. A wrong but verified learner
   row fails closed if its address does not corroborate the intended account. On startup, after the migration, it copies a
   domain-separated hash of the already verified learner Google subject
   into an immutable singleton with Google issuer and source ID, and creates
   one distinct non-routable admin row. That row has no native password.
   It does not update the source or shared ops principals. A concurrent/cold
   retry is a no-op only for the same source/subject/principal; any mismatch
   refuses startup rather than rebind. Logs expose only fixed event/outcome
   and new/existing internal principal ID; never subject, email, token or
   password. No independent worker or public route is required.
4. Confirm Render log outcome `created` or `unchanged`, capture the numeric
   `principalID` result, confirm normal learner and native ops browser smoke,
   and **remove all three** provisioning variables, including the address. With the pilot off, confirm
   the normal health/logs again. A lost receipt can be recovered by one
   authorized retry with the same exact source ID and corroboration, never another row.
5. Separately approve registering exact redirect
   `https://tdspace.onrender.com/admin/auth/google/callback` in the existing
   Google Web OAuth app. Keep the existing learner callback and JavaScript
   origin intact. No raw subject or Google client secret needs to be copied.
6. In a separate activation change use `GOOGLE_ADMIN_PRINCIPAL_ID` from the
   receipt and a fresh `GOOGLE_ADMIN_SESSION_GENERATION` (16–64 URL-safe
   characters), and only then opt in with `GOOGLE_ADMIN_PILOT=1`. The verified
   signed issuer/subject must match the stored immutable binding; no raw
   subject env is used. Keep learner settings untouched. Verify real owner
   sign-in in a clean browser and then with an existing learner session.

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
admin generation. Do not re-enable the one-shot provisioning flag for an
alternate row. The singleton stays for audit and cannot be replaced by the
startup path. The DB migration is additive; do not down-migrate live data.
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
