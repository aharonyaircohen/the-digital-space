# Shared brand tokens and the develop visual gate

`app/tokens.css` owns brand colors (including theme mappings), the typography
scale, three component radii (8/16/24px), shadows and the 44px target minimum.
`--r-pill` remains a compatibility alias to the largest radius. Circular artwork
and the portrait silhouette retain their illustrative shapes. Photograph overlays
keep independent semantic roles so they remain readable in both themes.

Site, article and masa styles consume those roles. MUI retains its numeric 16px
shape seed as an adapter, while component overrides use the CSS tokens. Native
controls, MUI links and breadcrumb links share the target minimum. Photo credits
use the 12px caption token. Existing copy is unchanged.

## Check behavior

`node ops/qa/visual-baseline.cjs` remains compatible with its existing imported
post-deploy API and adds the PR capture/comparison entrypoint. `visual-ci.cjs`
captures the current approved staging first, then compares a **separate PR
preview**. Both deployments must attest their respective full commit SHA through
`x-build-sha` before any credentials are sent, on every page, and after capture.
Staging must match the PR base commit; a stale deployment fails rather than
silently comparing against a different version.

The matrix includes all 23 audited screens plus eight remaining public/learner
GET templates and aliases: 31 × 390/768/1280 × light/dark = 186 full-page cells.
Aliases and feature-gated GET redirects have explicit accepted destinations;
the candidate must retain the reference's actual status and destination.
The page inventory test fails when a new page template lacks coverage.
The four explicit environment restrictions in `visual-pages.cjs` are Payload
admin (separate admin baseline/palette) and three synthetic/private preview
screens that cannot render on this staging service. This gate does not claim
coverage of authenticated admin or inaccessible feature-flag branches.

Every screenshot uses the existing name/email/input masking policy and a fresh
context. Only one explicit dedicated QA login is allowed per deployment; all
browser writes, playback/progress submissions, cross-origin navigations and
protected course requests are blocked. No forms are filled or submitted.
The login must resolve to the dedicated staging learner 3. Credentials/tokens
are never written to manifests or logs. Captures run serially under 1536MB.

PNG validation rejects blank/corrupt images, incomplete matrices, wrong themes,
wrong origins/SHAs, dimension changes and tampered references. The same pinned browser captures both deployments in a run; **any differing
RGBA pixel fails**. There is no percentage budget, baseline rewrite, diff allowlist or
automatic acceptance. Intentional design changes need independent approval and
an approved staging baseline update; explaining a difference alone does not
make it pass.

Visible direct text below 12px, actionable targets below 44px in either dimension,
and horizontal page overflow also fail. Inline links are included. Native
checkbox/radio labels count as their associated hit area. Disabled/hidden/inert
controls are excluded. Below-fold elements are checked. Offline browser tests
prove failures at 11px/43px and acceptance at 12px/44px, both themes, including
320px RTL component layouts.

## Required repository configuration (live acceptance blocked)

PR #294 restores `.github/workflows/visual-gate.yml` and `ops/qa/visual-ci.cjs`.
The `Visual gate / visual-baseline` check runs on every PR targeting develop,
without path filtering or a skip-on-missing-secrets condition. Draft #295 remains
held; it is no longer needed for this wiring. Regression tests exercise serial
reference/candidate orchestration, configuration rejection before login, capture
failure propagation and the unconditional workflow. Configure:

- Actions variable `VISUAL_PR_ORIGIN`: isolated HTTPS Render preview for the PR,
  named `course-hub-private-preview-pr-<number>[-suffix].onrender.com`. Its
  `x-build-sha` must equal the PR head, not the merge ref or staging SHA. Update
  the variable for the active PR; simultaneous PR captures queue serially.
- Actions secrets `VISUAL_LEARNER_EMAIL` and `VISUAL_LEARNER_PASSWORD`: dedicated
  synthetic learner 3 credentials available in the isolated preview dataset.
- Turn email sending off in the preview service itself. The workflow's
  `EMAIL_SENDING_ENABLED=false` does not configure a remote service.
- Require `visual-baseline` in develop's branch protection/ruleset. A workflow
  status alone cannot prevent an unprotected merge. At implementation time,
  develop had no required status checks in its ruleset, and no Actions variables
  or secrets were configured. The workflow alone does not enforce the merge gate.

Without these settings, the check is deliberately red. This PR neither deploys a
preview nor changes branch protection. Never point comparison at staging itself.
The hosted runner uses a concurrency group; deployment SHA checks also reject a
staging change during capture. VPS captures must additionally acquire
`/srv/codex/staging.lock` with PID/job/UUID and release only their own token via
an EXIT trap. The writer's before evidence follows this protocol.

Masked before/after PNGs and manifests are retained for seven days as an Actions
artifact, including on failure. A reference records usability debt without
accepting it: the candidate must meet the absolute 12px/44px limits regardless
of whether the debt already appeared on staging.

## Reproduction

Run `npm run test:unit`, `npm run typecheck`, `npm run lint`, and the four serial
browser tests in the existing `article-table-layout` job. Local browser deps:
`NODE_PATH=/srv/ops/qa/node_modules PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers`.
The shared QA runner entrypoint is `/srv/ops/qa/kod-vq5-systemic.cjs`; set
`SYSTEMIC_REPO` to the checkout to verify. It tests components, not a deployment,
and does not replace the real 186-cell visual check or standalone review.
