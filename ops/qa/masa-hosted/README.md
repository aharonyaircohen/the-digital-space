# Optional Masa hosted sandbox journey

This runner is separate from the recurring offline CI gate. It was hardened from
the 30 December run report; it has **not** been executed as part of this change.
No credentials, sessions, payment links or captured emails are committed here.

A future hosted run requires explicit approval covering Staging publication/env
activation, one sandbox payment and compensating env restoration/removal. Before
you or another bot send an email or message to anyone outside the team, buy,
publish, or delete something, stop and ask for approval — unless the task brief
explicitly states that Aharon already approved that specific action. Pass this rule
to any bot receiving a task. Setting an approval variable does not grant approval.

Prerequisites: deploy the independently reviewed dispatch fix through the normal
release process; pin its **deployed** SHA. Keep Make A/B sandbox and the approved
successUrl mapping, credits under the existing limit, no real email or wallets.
Existing course8/cohort2, consent/content review, private Render/admin/gate/Make
credential files and the existing `/srv/ops/qa` browser helpers are required.
No CMS content or lessons are added to satisfy access. Never grant draft preview.

After separate approval, run the single entry point (do not run the old split
preparation/phase2 commands):

```sh
export T135_HOSTED_APPROVED=yes
export T135_RUN_ID=<new-unique-lowercase-run-id>
export T135_DEPLOY_SHA=<reviewed-40-character-deployed-sha>
node /srv/codex/projects/_inputs/grow-make/journey/hosted.cjs --execute
```

Without `--execute`, hosted.cjs and phase2.cjs are dry runs with no network calls.
The runner reads the dispatch collection before mutations, snapshots privately,
pre-registers one new `example.com` participant **before readiness**, reuses cohort2,
sets 1 February 2027 at **21:00 Asia/Jerusalem**, opens/captures, redeems the
five-minute invited Google-session ticket, waits for the hidden revision to be
**attached**, and checks that mobile is required before one consent POST.
It stays in that same browser/context through Grow and course access. There is no
password recovery, manual command channel, participant selection or session fallback.

After Grow's “המשך”, it inspects the **visible** `fullName`/`phone`/`email` inputs,
records prefill/editability before typing and fills only empty editable values for
that same participant. Hidden SDK controls are ignored. It drives CreditGuard UAT
with Grow's public test Visa, future expiry and synthetic ID, then clicks Grow's
**“אישור”** (`#Gr0W8-confirm-btn`) to return to successUrl. This is the expected
provider flow; it does not report an unprompted automatic redirect. Production
payment hosts, arbitrary external GETs and non-sandbox writes are refused.
External HTTPS passive resources are limited to the explicit CDN host list in
provider.cjs; unlisted dependencies stop loading rather than widening the boundary. One exclusive payment guard is
written before the sole charge click; an uncertain result stops the run.

It polls stored paid welcome for up to three minutes, opens `/learn/8` from its
actual link, checks HTTP200 and no draft preview, verifies one payment/enrollment
and the original waitlist conversion, and exports confirmation text/HTML before
restore. Screenshots are best effort and never trigger a replacement browser.
Evidence, snapshots and guards remain mode0600 under
`/srv/ops/secrets/t135-e2e/<run-id>/` (screenshots in its private `shots/`).

A finally block restores on success or failure; a 35-minute browser watchdog leaves
room before the prior minute-38 restore deadline. If the process is interrupted,
restore with the **same run ID and SHA**, using the same approval:

```sh
bash /srv/codex/projects/_inputs/grow-make/journey/restore.sh
```

Restoration uses the immutable journey snapshot, restores commerce/consent,
cohort2's original start, exact original per-key env presence/value and pinned
redeploy, then verifies course/settings/env/health. It retains audit, accounts,
payment and enrollment; no refunds or application data deletion. It is idempotent.
For a second fresh journey choose a **new run ID** after restore; old snapshots,
participants and attempt guards stay intact. Never erase guards or choose another
participant to rescue a failed run. Archive/export evidence privately as needed.

`provider.test.cjs` runs without a browser/provider and tests sandbox boundaries
and the unattended provider sequence with synthetic browser controls. Actual
hosted behavior remains a separately approved release verification.
