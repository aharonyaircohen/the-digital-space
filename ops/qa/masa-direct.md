# Direct public paid registration acceptance — tasks#145

Offline: `bash tests/run-masa-journey.sh` exercises the real public Admin commands,
a NEW verified Google identity with REGISTRATION_OPEN=true, no waitlist record,
no added invitation/dispatch, and mocked Grow/Make link creation at 36000 ILS.
No external OAuth or provider call is made.

Browser components: `NODE_PATH=/srv/ops/qa/node_modules MASA_SHOTS=<job>/shots node --test ops/qa/masa-direct.browser.test.cjs ops/qa/masa-return.browser.test.cjs`.
Covers RTL 390/1280 light/dark, refund below both payment CTAs, regular FAQ,
360 ILS and stored paid screen. Require the exact cancellation policy in both CTA notes and both price FAQs; only the paid screen adds the approved cancellation contact immediately after it. Short approved FAQ is covered by the unit renderer.

After an approved deployment/opening only, perform journey/README.md's direct
public steps. With a fresh Google account, navigate from the course page through
Google and consent to Grow/Make; verify 360 ILS, never 520, and stop before paying.
GET the old waitlist URL; require 308 to /courses/masa-banishima. Verify existing
Staging CMS content compatibility before release; do not reseed or edit CMS for QA.
Verify confirmation preview contains the exact shared cancellation policy and unchanged
21:00/Google Meet line, with EMAIL_SENDING_ENABLED=false. Do not send anything.
