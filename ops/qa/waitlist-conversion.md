# Waitlist conversion QA

Run from the fixed repository with a job-owned absolute TMPDIR:

```
EMAIL_SENDING_ENABLED=false TMPDIR=/absolute/job/tmp CONVERSION_QA_RUN=true node ops/qa/waitlist-conversion-fixture.mjs
```

This loopback-only synthetic browser fixture bundles the actual React wizard and stubs its API. It does not claim real Payload HTTP/session/provider coverage. Playwright comes from `/srv/ops/qa/package.json`; no install or production access occurs. It runs 390/1280 light/dark, keyboard focus, overflow, English/LTR chrome, save/confirm/preview/prepare/launch, separately unchecked manual-opening acknowledgments and zero external requests. Screenshots and evidence remain under `$TMPDIR/conversion-browser`. Omit `CONVERSION_QA_RUN` to leave the local fixture running for manual inspection.

Real local Payload acceptance (independent review):

1. Bootstrap an isolated local database with separate migration owner and restricted runtime role; keep sending disabled. Feature activation with an owning/elevated runtime must reject.
2. Sign in as enabled test Admin. Follow a synthetic course's **Open registration workspace** link.
3. Set a recommended minimum below current interest. Save: registration stays draft and no clock/send starts.
4. Confirm priority plan: ready state, starts/expiry remain empty. Reload and verify persisted draft.
5. Preview exact subject, HTML/text and fallback; database journal/recipients unchanged by preview. Verify excluded/suppressed/enrolled/phone-only entries are absent; inspect original cohort preferences.
6. Prepare exact snapshot, explicitly review scope and digest. Add another synthetic lead: snapshot must not expand.
7. Both launch checkboxes start unchecked. With transport disabled, approval/launch must reject and leave starts/expiry empty. With a directly injected local no-network transport, launch commits activation and immediately dispatches; verify exactly 48 hours and reject stale digest/revision.
8. Prepare more than 200 synthetic recipients. Verify the complete count/digest, five masked samples, all frozen recipient rows, and bounded continuation. Repreview/reprepare an unlaunched batch without cancelling the offering; old snapshot remains cancelled history.
9. Use verified synthetic learner identity; exercise correct/wrong/unverified/expired/replay/concurrent claims and public consent coupon settlement through the domain SQL suite. Verify enrollment, redemption, payment and checkout correlation and audit rollback. No token/email in URLs. Current Grow adapter must remain unavailable.
10. At 18h and 6h remaining, preview reminder only for accepted original opening recipients. Outside that interval reject; never schedule sends or auto-open.
11. At expiry priority closes, public remains closed and overdue action is visible. Explicit public command opens; cancellation retains evidence.
12. Anonymous/learner/disabled Admin and missing/wrong Origin/CSRF must fail every mutation. Native Local API overrides and app/worker SQL UPDATE/DELETE/TRUNCATE must reject journal mutation.
13. Repeat at 390/1280 light/dark with keyboard; inspect isolated approved email iframe without changing authored content. Save screenshots.

No external emails, purchases, deletion, publishing, push or live data changes are authorized by this QA plan. Ask for explicit approval before such actions unless the task brief records Aharon's approval of that exact action. Do not delegate this QA to another bot without passing that rule.

14. Review paged recipient results and aggregate counts. Unknown/sending/failed attempts require positive non-delivery evidence plus explicit reauthorization; sent attempts reject. Exercise provider-result journal failure and signed opt-out racing final transport using the no-network SQL fixture.

Actual Payload Admin session/draft verification (loopback synthetic fixtures only): run `node ops/qa/waitlist-conversion-admin.mjs` with `EMAIL_SENDING_ENABLED=false`, `CONVERSION_QA_BASE`, `CONVERSION_QA_COURSE_ID`, `CONVERSION_QA_ADMIN_EMAIL` (test domain only), `CONVERSION_QA_PASSWORD`, and an absolute `CONVERSION_QA_OUT`. It asserts the course is a retained synthetic conversion fixture before saving, exercises persisted drafts and rejected CSRF/cross-origin requests, checks English/LTR and overflow, and captures 390/1280 light/dark screenshots. It does not launch a campaign or purchase.

With sending disabled, the actual launch command must reject before starting any priority clock. The exact 48-hour activation and transport-failure cases are verified through the explicitly no-network local SQL transport seam. A real launch is a separately approved external-send action. Active sending attempts cannot be requeued; terminal unknown/failed reauthorization retains the original provider key, observes deduplication/delay gates, and stops after three attempts.
