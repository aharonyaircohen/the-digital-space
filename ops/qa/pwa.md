# PWA browser checks

`tests/run-public-social.sh` runs `pwa.spec.cjs` against an owned production
Next server when `PWA_PLAYWRIGHT_CLI` is set. It supplies `PWA_BASE_URL` and
`PUBLIC_SOCIAL_FIXTURES` so genuine installability and signed-in checks run.
Use Playwright's `--repeat-each=3` to check consecutive fresh profiles.

Chromium evaluates installability asynchronously for each document, including
reloads. A visible server-rendered footer and an active service-worker controller
do not establish that `beforeinstallprompt` has fired. The genuine check waits
for that document's real event within 20 seconds, then requires the actual install
button to be visible within the normal five-second assertion budget. The same
readiness helper applies to the initial page and both theme reloads. CDP manifest
and installability errors must still be empty; no synthetic event or browser
heuristic bypass is used in the genuine check. Attached evidence includes event
timing for each document.

The separate delayed-event regression uses an ephemeral context and a synthetic
prompt scheduled after 5.5 seconds on a reloaded document. Removing the event
readiness wait reproduces the former five-second visibility timeout. Existing
browser checks cover single-use prompts, click-only behavior, standalone mode,
iOS hints, worker updates, private-cache exclusion, and light/dark RTL layouts at
390px and 1280px.
