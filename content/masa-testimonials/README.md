# Approved Masa landing testimonials

Source repository: `aharonyaircohen/digital-reality-source`, branch
`business/breathing-post1-seven-days-brief`, `business/breathing-testimonials.md`.
Original Git blob: `dc687182a646b6f805bf08b0dace737f1b2404e9`.
`source.md` is byte-exact. `quotes.json` removes only Markdown image syntax,
section syntax and the two-space Markdown hard-break markers. Every visible
character, embedded space (including NBSP), typo, emoji and quote line break is
preserved. The final source sentence about missing photos is editorial metadata.
Images are the three original repository blobs, stored outside `public/`.

`MASA_SHORT_LANDING_ENABLED=true` enables the shortened page and original-image
route locally, or on the existing private-preview Staging service only. It defaults
off, rejects Production/unknown Render identities, and is never configured by this
change. Every image response (including 404) is private/no-store; no optimizer URL
is used. Next local image patterns exclude this route even for manually crafted
optimizer requests, so optimizer caches cannot retain photos after flag disablement.
No CMS writes, migration, article or survey edits.

The approved proposal's pending-approval lines are superseded by the task brief.
Chief's 18:46 override removes journeyMeetings and omits the proposed replacement.
For the practice merge, the existing practiceBody opening sentence is reused before
the existing safety paragraph; its repeated practice/experience/safety sentences
are omitted. The bottom cycle eyebrow is hidden because its current accuracy is
unverified. Existing schedule-driven intro-evening behavior remains conditional.

Checks: `node --test tests/masa-short-landing.test.mjs`, plus existing landing tests.
GET-only actual app QA: `MASA_REPO=... MASA_SHOTS=... node ops/qa/masa-short-landing.cjs`
against flag-on/off local ports 8877/8878. The same runner is installed under
`/srv/ops/qa/masa-short-landing.cjs`. Use one `.next-proof` directory for builds.
