# Learner login and logout hydration regression

From the private repository root, with the lockfile dependencies installed
(`npm ci --include=dev`, Node 24.22.3) and Python 3 with Playwright:

```sh
python3 -m pip install playwright==1.62.0
python3 -m playwright install chromium
NODE_ENV=production node --import tsx tests/login-hydration.mts
```

Instead of installing a managed browser, set `COURSE_CHROMIUM` to an existing
compatible Chromium executable. Override the Python interpreter with `PYTHON`.
Only for an isolated runner that cannot start Chromium's normal sandbox, set
`COURSE_CHROMIUM_NO_SANDBOX=1`. Verified with Playwright 1.62.0 and Chromium
158.0.8127.0.

The harness serves the **actual learner LoginForm** from a temporary loopback
HTTP port, SSRs it and holds real React hydration for at least 3.5 seconds and
until the test releases it. It checks normal and high-density Chromium viewports
(360 CSS px, DPR 1 and 2) and a JavaScript-disabled context. Learners can type
before hydration; clicking or pressing Enter must not send a request, typed values must survive, and
there must be exactly one JSON login POST per hydrated case before navigating
to the requested course. The no-JS note is checked in the document source and
no-JS submission must not occur.

The real **LogoutButton** is also held before hydration (360 CSS px, DPR 2):
an early click must not appear actionable or send a request, and a later click
must make one Google logout request and one native request, then navigate to
the mock sign-in page even when the latter returns Payload's no-user status.

The response/connection flows are mocked. Nothing contacts a
deployed site, Payload server, database or Google; all input is synthetic. This
does not verify deployed browser login or admin. The existing Google/Payload
HTTP suite still tests server-rendered disabled form markup and auth behavior.

For each milestone, retain the reproducible command and expected outcome, add an
automated regression for each fix, then separately check the learner and admin
entry points on the exact deployed revision before choosing the next improvement.
