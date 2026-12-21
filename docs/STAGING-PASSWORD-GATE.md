# Staging preview password boundary

The gate activates at runtime only for `STAGING_GATE_ENABLED=1`, staging app
mode, `RENDER=true`, service `srv-dc3hk5gu01pc73emb7n0` and hostname
`course-hub-private-preview.onrender.com`. Any other combination retains normal
Next routing. Missing or malformed credentials on that deployment fail closed.
Payload Admin retains its existing UI and independent application authorization.

Use `npm start` or `bash staging/start-render.sh`. The launcher delegates to the
original Next CLI when inactive. When active it starts a custom Next server that
runs the same boundary as `proxy.ts` before Next's URL normalization and applies
final noindex/no-store headers after static handlers. This is necessary because
real Next `next start` returns `/healthz/` redirects before proxy execution and
can replace static cache policies. Directly invoking `next start` omits this
outer protection and is unsupported for the enabled preview. Proxy coverage is
retained as defense in depth; no matcher paths are excluded.

The only unauthenticated content is exact GET/HEAD `/healthz` returning `ok`.
Exact GET/HEAD `/favicon.ico` returns empty 204, never icon bytes or cookies.
Login is a self-contained HTML 401, no JS, external assets or application layout.
All APIs, Admin, media and Next/public assets remain protected. Successful login
sets a 12-hour Secure/HttpOnly/SameSite=Lax `__Host-staging-gate` JWT. It grants
preview access only; Payload/user checks still run. Clear the cookie to leave the
preview. Logout UI is intentionally omitted (optional in the spec).

The gate reuses approved login title/button `כניסה`, label `סיסמה` and generic
failure wording from the existing session UI. Tokens are generated from the
canonical `app/tokens.css`; run `npm run tokens:embed` after token changes.

## Browser-driven specification adjustment

Chromium sends `Origin: null` for native HTML form navigation when the document
sets `Referrer-Policy: no-referrer`. This makes the spec's simultaneous exact
Origin validation unusable without JavaScript. The implementation uses
`Referrer-Policy: strict-origin`: no path/query is disclosed, native forms send
the fixed origin, and missing/null/foreign origins still receive 403. The browser
regression exercises the actual form and does not synthesize its Origin header.
The outer staging server is the app-wide response/header solution required by
the specification when proxy-only interception is insufficient.

## Operator settings (not provisioned by this change)

Set only on the named staging service, hash and signing secret before the flag:

| Name | Value |
| --- | --- |
| `STAGING_GATE_PASSWORD_HASH` | `scrypt$16384$8$1$` + 32 lowercase salt hex + `$` + 64 lowercase derived-key hex |
| `STAGING_GATE_COOKIE_SECRET` | 64 lowercase hex characters encoding 32 independent random bytes |
| `STAGING_GATE_ENABLED` | exact ASCII `1` |

Generate inside a trusted operator process with the existing password in its
environment. Do not enable tracing or print the resulting dictionary:

```sh
python3 - <<'PY'
import hashlib, os, secrets
password = os.environ['WEB_APPS_PASSWORD'].encode('utf-8')
if not 1 <= len(password) <= 1024:
    raise ValueError('Password byte length must be 1..1024')
salt = secrets.token_bytes(16)
key = hashlib.scrypt(password, salt=salt, n=16384, r=8, p=1,
                     dklen=32, maxmem=64*1024*1024)
settings = {
    'STAGING_GATE_PASSWORD_HASH':
        'scrypt$16384$8$1$' + salt.hex() + '$' + key.hex(),
    'STAGING_GATE_COOKIE_SECRET': secrets.token_bytes(32).hex(),
    'STAGING_GATE_ENABLED': '1',
}
# Keep settings in memory and pass directly to the trusted Render API client.
# Never print settings/password or save them to files, logs or shell arguments.
PY
```

The operator must verify the service identity and Render's current per-key API
contract before setting values through authenticated HTTPS. Restart/redeploy
staging only after all three settings exist. This implementation job does not
write Render settings, merge, or deploy. Disable with flag `0`/unset and restart.
Rotate password hash and signing secret together to invalidate sessions.

The limiter intentionally uses one shared process bucket: five attempts per
15 minutes, at most four concurrent verifications, no trusted arbitrary
X-Forwarded-For. TTL storage is bounded to 10,000 live keys and saturates closed.
It resets on restart and does not aggregate replicas. Add independently reviewed
edge/distributed throttling before scaling; this is a small private preview.

Previously downloaded bytes cannot be revoked. Before live acceptance the
operator must verify staging CDN/cache invalidation with a clean browser and
repeat authenticated/unauthenticated requests. Provider-generated maintenance or
network errors outside this application need Render-side policy if literal
provider-response coverage is required. No live protection is claimed before
operator provisioning, deployment and live verification.

## Verification

`npm run test:unit` includes configuration, exact UTF-8 passwords, JWT purpose /
algorithm / expiry / rotation, CSRF, local redirects, bounded form parsing,
limiting, HTML escaping, route/method matrix and final HTTP response headers.

After `npm run build`, run `npm run test:staging-gate` for the real production
Next server. `tests/staging-gate.browser.cjs` uses an owned, seeded PostgreSQL
fixture and loopback TLS and browser DNS mapping at 390×844 / 1280×900,
light/dark. It exercises native forms, wrong password, session, assets, refresh,
new tab, expiration, malicious next and screenshots. No live staging data is
used. A separate production/unset browser fixture proves public access without gate cookies. `tests/run-public-social.sh` runs both proofs after the existing migrated
fixture/production-build proof; that job is already required in PR CI.

The VPS QA entry point is `/srv/ops/qa/staging-password-gate.cjs`. Set
`STAGING_GATE_QA_REPO` to the owned checkout and `GATE_BROWSER_ARTIFACTS` to its
artifact directory. Its database must be disposable and contain the existing
public-social synthetic fixtures; never point it at production or live staging.
