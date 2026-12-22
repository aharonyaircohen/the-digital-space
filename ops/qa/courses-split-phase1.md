# KOD-221: Courses Phase 1 Admin checks

Use the existing English-only Admin harness and an existing local fixture. No DB writes, course creation, publication, waitlist sync, checkout completion or outbound traffic is authorized. Do not run mutation-heavy `tests/smoke.mjs` against staging. Email sending must stay disabled.

1. Run `node --test tests/courses-split-phase1.test.mjs tests/admin-language.test.mjs tests/course-catalog.test.mjs tests/offering-phase4.test.mjs tests/registration-switch.test.mjs` from the fixed repo with Node 24.22.3.
2. Offline browser fallback: run `ADMIN_EN_REPO_ROOT=/srv/codex/repos/the-digital-space ADMIN_EN_EVIDENCE_DIR=/srv/codex/projects/kod-courses-split-phase1-work/shots node /srv/ops/qa/admin-english-components.mjs`. It renders real Admin components, blocks external requests and checks 390/1280 light/dark, English chrome, overflow and preserved Hebrew preview content. These are component screenshots, not native edit-screen evidence.
3. When a local authenticated Payload server with an existing fixture is available, set `ADMIN_EN_BASE_URL` to its IPv4 loopback origin, use the existing test Admin credentials without logging values, set `ADMIN_EN_PATHS_JSON` to the existing Course edit route, and run `/srv/ops/qa/admin-english-only.cjs`. Use `ADMIN_EN_AUTHORED_JSON` for exact stored multilingual values. The harness covers light/dark, 390/1280 and fresh/persisted Hebrew language preferences, screenshots and request guards.
4. On that edit screen verify `catalog.status`, root `growPageUrl`, `growExpectedSum`, `growPageId` and `landing.template` have no editors. Verify `catalog.display`, commerce price/connection/registration, approved multilingual content editors and Grow webhook controls remain. Inspect only; do not activate controls or save.
5. Verify the survey editors and their values are unchanged. Record the deployed SHA and real fixture ID without exposing learner data. The separate live staging PR #341 parity check remains mandatory before hiding any survey editor.

Record native edit-screen checks as unverified when no local authenticated server exists; do not relabel fallback evidence as staging proof.
