# DS-06B / #8 — local browser observation

Release runtime `7909bd6a4c9bb4a05b3cea0bac01357ebace2342`; synthetic data only. Continuity ID `TDS-20261126-5c70db0-next` was consumed once at 10:36:18 UTC. Final engine/browser run observed complete by 10:40:02 UTC on 26 November 2026. No product source or host touched.

- Actual enrolled synthetic learner, real local Next/Payload/PostgreSQL 17.12/Chromium. Skip focuses main; after hydration Escape from the open mobile navigation returns to summary; selecting a video lesson takes focus to its visible heading. No provider requests or iframe.
- **Finding:** a real Tab onto the already selected video lesson had `focusVisible=true` and `aria-pressed=true` in light and dark, but computed outline is none / 0px and box-shadow none. There may be a subtle fill. This did not measure visible fill difference or assert a general accessibility violation.
- Computed body text / body background: 13.73 in light, 15.67 in dark. Not coverage of all rendered UI.
- 0px horizontal page overrun on a representative course at 360 and 1280 with CSS zoom=2, both modes. This is not native browser zoom or a general WCAG result.
- Final observational suite exit 0, including these observations; it is not a claim the focus ring passed.

With existing local Chromium/PG, enable the documented loopback guard and local preview flag; replay `PROOF_SKIP_SMOKE=1 PROOF_EXTRA=tests/qa_focus_reflow_runner.mjs TDSPACE_LOCAL_PUBLIC_PREVIEW=1 bash tests/run-local.sh` with `COURSE_CHROMIUM` set to the verified local binary. No external service or actual credentials.
