# Lesson resource links

The rendering boundary owns URL validation (`lesson-link-policy.ts`), immutable
root-paragraph segmentation (`lesson-resources.ts`), card presentation
(`lesson-resource-list.tsx`) and converter orchestration (`lesson-body.tsx`).
The existing public link policy owns target/rel after validation. The video player
and embed allowlist remain separate. `/admin` is outside this boundary.

Lesson 20 needs no CMS body update after deployment and no source/seed edits:
the existing generated body already contains both approved destinations. Cards
hide legacy raw URL labels at render time. No localized copy was added; a future
localized new-tab announcement needs approval because no approved string exists.

Run unit tests with the repository-pinned Node 24.22.3:

```sh
npm run test:unit
node scripts/external-link-guard.mjs
npm run lint
npm run typecheck
npm run build
```

The VPS QA runtime already supplies Playwright. From the repository:

```sh
NODE_PATH=/srv/ops/qa/node_modules \
LESSON_LINK_SHOTS=/absolute/job/shots \
LESSON_LINK_RESULTS=/absolute/job/tmp/playwright \
node /srv/ops/qa/node_modules/playwright/cli.js test \
  --config ops/qa/lesson-resources.playwright.config.cjs --workers=1
```

Use an unused `LESSON_LINK_PORT` (default 3424); an existing listener is never
reused. The QA runner uses the repository-local esbuild and the installed
Playwright runtime. It renders the exact generated closing-unit body inside real
LessonBody, LearnerTheme, SiteHeader and lesson navigation components with inert
routing. It blocks third-party requests; link destinations are intercepted when
clicked. No account enrollment, CMS write or provider playback occurs.

Acceptance covers 390×844, 1280×800 and stress widths 320/768 in both themes:
anchors, target/rel, keyboard activation, null opener/absent referrer, same-tab
internal navigation, unsafe-protocol rejection, RTL, loaded local fonts, contrast,
focus, tap targets, full wrapping and overflow. Four screenshot PNGs and geometry
JSONs are written to `LESSON_LINK_SHOTS`. These are synthetic browser evidence,
not live staging evidence. Live staging verification and an independent visual
review must be recorded separately before merge; no merge/deployment is performed
by this task.

The versioned `ops/qa/kod-lesson-resources.cjs` is the installed QA entry. After
independent review, install only this new wrapper into `/srv/ops/qa`; preserve all
existing package metadata and runners. Run with `LESSON_LINK_REPO` naming the
reviewed fixed checkout, `NODE_PATH=/srv/ops/qa/node_modules` and Node 24.22.3.
The wrapper invokes the repository-owned spec with `--workers=1`. Record source
and installed SHA-256 hashes in the job evidence; no app deployment is involved.

The shared renderer accepts the displayed lesson title and omits only a matching
leading rich-text heading after Unicode/whitespace normalization. Stored CMS copy,
subsequent headings and nonmatching headings remain intact. Navigation omits an
unavailable direction at either boundary, including single-lesson courses.
The fixture uses the preceding source unit's Hebrew title. Browser assertions
cover a single closing heading, Hebrew navigation subtitles and both boundaries.
