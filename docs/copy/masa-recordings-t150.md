# Masa recordings FAQ (tasks#150)

Business level2 approval ask-6w5mvv follows Aharon's January recordings YES decision on2027-01-02 at10:29 (Chief ask-3ab24o; Business ask-szhk7j).

Approved sessions answer:

המפגשים מתקיימים בשידור חי אונליין, וההקלטה של כל מפגש עולה לקורס בבוקר שאחריו.

The shared long/short landing body renders `copy.faqLiveAnswer`. There is no separate sessions answer in `approvedShortCopy`; its other approved short-form answers stay independent. The approved answer has one runtime source, `content/journey-copy.json`. The archived long-page copy is updated too.

## Existing CMS evidence and deployment behavior

Before release, password-gated GETs on Staging returned200 for `/courses/masa-banishima` and `/admin/api/site-journeys?where[slug][equals]=masa-banishima&limit=1&depth=0`. The published `site-journeys` row id1 contains the undecided-recordings answer in `copy.faqLiveAnswer`; the page rendered that old answer. Evidence: job `kod-t150-recordings-work/tmp/staging-cms-before.jsonl`. No learner, enrollment or private user data was queried.

`page.tsx` loads the published journey through `loadSiteJourney`, then calls `journeyCopy`. Deploying source JSON alone does not update CMS data. `seedJourney` creates a journey only if absent and never updates an existing row. This release intentionally binds the approved `faqLiveAnswer` at the `journeyCopy` presentation boundary for both layouts. It preserves stored CMS data and all other CMS fields. Editing this one CMS field alone will not change its rendered answer while the approved binding is in place; a future approved answer must update the source JSON or explicitly retire that binding.

No CMS seed, migration, CMS update, environment change or sending change is required or authorized. Sending remains OFF (#101). PR465 remains separate and unmerged, with no overlapping files.

## Validation

Regression tests cover exact JSON/archive copy, stale complete object and serialized CMS input, preservation of another edited field, input immutability, validation failure and an existing-row seed that cannot create/update. Existing short/long landing tests also run. `ops/qa/masa-recordings-t150.cjs`, installed under `/srv/ops/qa` after independent review, performs password-gated GET assertions and390/1280 light/dark screenshots of the expanded sessions FAQ, checks no horizontal overflow, and verifies the existing CMS answer remains unchanged. It permits only same-origin GET browser requests; gate authentication uses the existing QA helper.
