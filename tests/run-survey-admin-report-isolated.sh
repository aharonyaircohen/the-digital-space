#!/usr/bin/env bash
# Orchestrate exact admin-report fixture only; never print child logs with generated credentials.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
fixture='e65024f19813f455ec09635831d87d4efec36f33'
app='41dc7b1d5ba55b5a783ef029df7a8f61eb22e124'
[[ "$(git rev-parse HEAD)" == "$fixture" && "$(git rev-parse HEAD^^^^^)" == "$app" ]]
git diff --exit-code HEAD --quiet
test -x "${PG_BIN:?}/initdb"
test -x "${PROOF_BROWSER:?}"
command -v timeout >/dev/null
command -v setsid >/dev/null
for v in ${!PG@} DATABASE_URL PAYLOAD_SECRET RENDER PAYLOAD_RENDER_STAGING CI_DEPLOY; do
  case "$v" in PG_BIN|PG_SHARE) continue ;; esac
  [[ ! -v "$v" ]] || { echo "Unexpected inherited $v" >&2; exit 1; }
done
unset SURVEY_NATIVE_LOCAL_PROOF SURVEY_NATIVE_ADMIN_PROOF PROGRESS_NATIVE_LOCAL_PROOF
root="$(mktemp -d)"
pid=
cleanup_group() {
  [[ -n "$pid" ]] || return 0
  if kill -0 -- "-$pid" 2>/dev/null; then
    kill -TERM -- "-$pid" 2>/dev/null || true
    for i in {1..20}; do kill -0 -- "-$pid" 2>/dev/null || break; sleep .1; done
    if kill -0 -- "-$pid" 2>/dev/null; then
      kill -KILL -- "-$pid" 2>/dev/null || true
      for i in {1..20}; do kill -0 -- "-$pid" 2>/dev/null || break; sleep .1; done
    fi
    ! kill -0 -- "-$pid" 2>/dev/null || return 1
  fi
  pid=
}
cleanup_on_exit() {
  cleanup_group || echo 'REPORT_CLEANUP residual process group' >&2
  rm -rf -- "$root"
}
trap cleanup_on_exit EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
ports_clear() {
  python3 - "$@" <<'PY'
import socket, sys
for port in map(int, sys.argv[1:]):
    with socket.socket() as s:
        s.settimeout(0.5)
        if s.connect_ex(("127.0.0.1", port)) == 0:
            sys.exit(1)
PY
}
ports_clear 8976 55576 8977 55577 || { echo 'REPORT_PREFLIGHT occupied port' >&2; exit 1; }
run_phase() {
  local mode="$1" port="$2" db_port="$3" rc=0 clean=0 scratch
  scratch="$(mktemp -d "$root/$mode.XXXXXXXX")" || return 1
  printf 'REPORT_PHASE mode=%s event=START utc=%s app=%s fixture=%s\n' "$mode" "$(date -u +%FT%TZ)" "$app" "$fixture"
  # The child owns a private PG cluster and scratch. The session group also bounds abandoned descendants.
  TMPDIR="$scratch" PROOF_APP_PORT="$port" PROOF_PG_PORT="$db_port" \
    setsid timeout --foreground --kill-after=12s 230s bash tests/run-survey-admin-report.sh "$mode" \
    >"$scratch/phase.log" 2>&1 &
  pid=$!
  wait "$pid" || rc=$?
  cleanup_group || clean=1
  ports_clear "$port" "$db_port" || clean=1
  # Whitelist existing fixed-form evidence only, not the underlying traceback/child logs.
  grep -E '^REPORT_(GUEST|LEARNER_ADMIN_DENIAL|LEARNER_COURSE|FRESH_ADMIN|ADMIN_DASHBOARD|ADMIN_AMBIGUITY) terminal_http=[0-9]{3} visible=true$' "$scratch/phase.log" || true
  if (( clean == 0 )); then rm -rf -- "$scratch" || clean=1; fi
  if (( rc == 0 && clean == 0 )); then
    printf 'REPORT_PHASE mode=%s event=PASS utc=%s app=%s fixture=%s\n' "$mode" "$(date -u +%FT%TZ)" "$app" "$fixture"
  else
    printf 'REPORT_PHASE mode=%s event=FAIL rc=%s cleanup_error=%s utc=%s app=%s fixture=%s\n' "$mode" "$rc" "$clean" "$(date -u +%FT%TZ)" "$app" "$fixture"
  fi
  # Do not start another phase if the previous environment cannot be proven clean.
  (( clean == 0 )) || return 2
  (( rc == 0 )) || return 1
}
off=0
on=0
run_phase off 8976 55576 || off=$?
if (( off == 2 )); then
  printf 'REPORT_PHASE mode=on event=NOT_RUN reason=cleanup_failed utc=%s app=%s fixture=%s\n' "$(date -u +%FT%TZ)" "$app" "$fixture"
  exit 1
fi
run_phase on 8977 55577 || on=$?
printf 'REPORT_FINAL off=%s on=%s app=%s fixture=%s\n' "$off" "$on" "$app" "$fixture"
(( off == 0 && on == 0 ))
