# Quiet-depth local preview engineering proof

Synthetic course summary and original local vector only. No real publication or third-party request. In development only, set TDSPACE_LOCAL_PUBLIC_PREVIEW=1 and bind Next to loopback. Other hosts and Render deny access; the ordinary app is unchanged with the switch disabled.

```sh
PG_BIN=/path/to/postgres/bin PG_SHARE=/path/to/postgres/share \
COURSE_CHROMIUM=/path/to/chromium PROOF_APP_PORT=8933 PROOF_PG_PORT=55533 \
NODE_OPTIONS="--require=$PWD/tests/bench-loopback-only.cjs" \
NEXT_IGNORE_INCORRECT_LOCKFILE=1 npm_config_offline=true \
PROOF_SKIP_SMOKE=1 PROOF_EXTRA=tests/quiet-depth-preview.mjs \
TDSPACE_LOCAL_PUBLIC_PREVIEW=1 bash tests/run-local.sh
```

Actual Next, local PostgreSQL 17.12 and Chromium at 360 CSS px: system dark on first load, explicit light across overview navigation, keyboard Tab reaches native scheme control after it is ready, explicit dark persists on reload and login; protected guest still routed to login, foreign Host denied; no external requests or iframe. Engineering precheck only. Keyboard-native option selection, desktop and contrast are QA checks; not a claim of live auth or publication.
