# Google learner pilot (disabled by default, local changes not deployed)

Only the Render service `srv-dc3itaq9lscs73b26tl0` at `tdspace.onrender.com` accepts the explicit pilot flag. Off by default, without
all settings, on any other host, or outside Render staging. No real credentials,
account data or cloud changes were used for local work.

Later setup, after explicit approval:
- Google Auth Platform → dedicated staging project → External/Testing → Clients
  → Web application. Address monitored support contact/authorized domain only if
  Google asks. Google Testing authentication-only exception means the application
  allowlist is authoritative for preview participation.
- Origin: https://tdspace.onrender.com
- Exact authorized redirect URI: https://tdspace.onrender.com/auth/google/callback
- Application vars to set later: `GOOGLE_LEARNER_PILOT=1`, `GOOGLE_CLIENT_ID`
  (public Web Client ID, no secret required for GIS identity-only), and
  `GOOGLE_PILOT_TESTERS` (explicit list of approved email addresses, comma-separated),
  plus `GOOGLE_PILOT_SESSION_GENERATION` (a fresh unique non-secret identifier of
  16–64 letters, digits, underscores or hyphens). Do not reuse an older generation.
- Preview accepts Google-authoritative Gmail addresses or a Workspace address
  whose verified hosted domain matches. It does not bind existing users by email
  or auto-enroll. Existing account collisions stay on the existing sign-in path
  while separate persisted-account linking is intentionally out of scope.
- The previous preview service must stay Google-disabled; never reuse its origin in the Google Web client. Native admin/demo and course ACL do not change. Do not down-migrate live learner data.

## Revocation and audit runbook

- To disable: save `GOOGLE_LEARNER_PILOT=0` and a **new** generation together; confirm
  the changed environment is serving requests. To enable again: use another new
  generation. Missing generation fails closed. Never use a historical generation
  if restoring configuration: change it before re-enabling.
- To remove or re-admit testers: save the new allowlist **and a fresh generation
  in the same change**, every time. Old sessions and in-flight login attempts
  remain invalid after re-admission. All allowed learners reauthenticate after
  generation rotation. Check the change is live before reporting access cut.
- Learner sessions expire after 30 minutes idle or 6 hours absolute (whichever
  comes first). The 5-minute signup attempt is single-use; the login page
  shows a refresh control when left idle and the server independently denies
  expired attempts.
- Server logs use `event=google_learner_auth` and a fixed outcome only, for
  onboarding/denials/retry, login with or without course access, and logout.
  Never add credentials, email, IP, user/course identifier, cookie or token.
  Native demo/admin logs are unchanged.

Local evidence on disposable PostgreSQL: use the existing local database
startup with migrations, then `node --import tsx tests/google-learner-http.mts`
and `node --import tsx --test tests/google-token-verify.mts`. These validate mock
provider HTTP handlers + real Payload and test signing keys; they are not a
provider test. Verify actual GIS rendering/cookies, chooser/mobile redirect,
test identity creation/enrollment/bookmark, logout/PDF and native admin/demo
in independent browser QA before removing the learner demo password form.
