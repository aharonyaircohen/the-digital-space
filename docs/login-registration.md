# Login during course registration

A validated canonical `/courses/<slug>/consent` return path switches the login
card to registration copy, a known course title (or a generic course title), and
a three-step indicator. Plain `/login` and learner return paths keep their
existing returning-learner copy. The Google POST action retains the validated
return path; the callback recognizes consent destinations without treating the
slug as an enrolled course ID. Destination consent routes retain their own guards.

`auth/learner-return.ts` owns the shared client-safe allowlist. It accepts exact
ASCII lowercase course slugs separated by hyphens and exact consent paths only;
absolute URLs, protocol-relative URLs, encoding, query strings, fragments,
extra path segments, controls and trailing slashes fall back to `/learn`.
The existing learner route allowlist remains in place. `google-config.ts`
re-exports the validator for existing server callers.

Regression coverage: `tests/login-registration.test.mjs` renders the actual login
route with request/configuration seams and tests copy, steps, form destinations
and hostile inputs. `tests/google-registration.test.mjs` exercises the real
attempt/callback handlers with synthetic identity stores for named and unknown
course slugs. No Google or payment service is contacted.

Browser QA: `ops/qa/login-registration.browser.test.cjs` runs the real route,
AuthCard, PortalFrame and learner MUI theme in a loopback fixture with cookies
and Google availability stubbed. It covers plain, returning, known/unknown
registration and hostile destinations at 390px/1280px in light/dark, RTL, no
horizontal overflow, 44px card targets and minimum 4.5:1 text contrast.
Set `REGGATE_SHOTS` for screenshots and `REGGATE_RESULTS` for measurements.
The standalone `/srv/ops/qa` entry uses `REGGATE_REPO` to locate a checkout.

Shared runner command (use an absolute checkout path):

```sh
REGGATE_REPO=/absolute/path/to/checkout \
NODE_PATH=/srv/ops/qa/node_modules \
PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers \
node --test /srv/ops/qa/login-registration.cjs
```

The shared entry loads this checkout's maintained regression rather than copying
its implementation. It makes no application or provider writes.
