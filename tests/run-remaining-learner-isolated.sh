#!/usr/bin/env bash
# Orchestrate exact learner fixtures only; never print child logs with generated credentials.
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
  cleanup_group || echo 'LEARNER_CLEANUP residual process group' >&2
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
ports_clear 8978 55578 8979 55579 8980 55580 || { echo 'LEARNER_PREFLIGHT occupied port' >&2; exit 1; }
run_phase() {
  local lane="$1" mode="$2" port="$3" db_port="$4" script rc=0 clean=0 scratch
  case "$lane" in survey) script=run-survey-browser.sh ;; progress) script=run-progress-browser.sh ;; *) return 2 ;; esac
  scratch="$(mktemp -d "$root/$lane-$mode.XXXXXXXX")" || return 1
  printf 'LEARNER_PHASE lane=%s mode=%s event=START utc=%s app=%s fixture=%s\n' "$lane" "$mode" "$(date -u +%FT%TZ)" "$app" "$fixture"
  # The child owns a private PG cluster and scratch. The session group also bounds abandoned descendants.
  TMPDIR="$scratch" PROOF_APP_PORT="$port" PROOF_PG_PORT="$db_port" \
    setsid timeout --foreground --kill-after=12s 230s bash "tests/$script" "$mode" \
    >"$scratch/phase.log" 2>&1 &
  pid=$!
  wait "$pid" || rc=$?
  cleanup_group || clean=1
  ports_clear "$port" "$db_port" || clean=1
  # Whitelist existing fixed-form evidence only, not the underlying traceback/child logs.
  grep -E '^[-0-9T:+.]+ (SURVEY_BROWSER|PROGRESS_BROWSER) (START|FAIL|PASS|WARMUP_FAIL) (off|on) app=[0-9a-f]{40} fixture=[0-9a-f]{40}$' "$scratch/phase.log" || true
  if (( clean == 0 )); then rm -rf -- "$scratch" || clean=1; fi
  if (( rc == 0 && clean == 0 )); then
    printf 'LEARNER_PHASE lane=%s mode=%s event=PASS utc=%s app=%s fixture=%s\n' "$lane" "$mode" "$(date -u +%FT%TZ)" "$app" "$fixture"
  else
    printf 'LEARNER_PHASE lane=%s mode=%s event=FAIL rc=%s cleanup_error=%s utc=%s app=%s fixture=%s\n' "$lane" "$mode" "$rc" "$clean" "$(date -u +%FT%TZ)" "$app" "$fixture"
  fi
  # Do not start another phase if the previous environment cannot be proven clean.
  (( clean == 0 )) || return 2
  (( rc == 0 )) || return 1
}
survey_on=0
progress_off=0
progress_on=0
halt() {
  printf 'LEARNER_INCOMPLETE reason=cleanup_failed after=%s utc=%s app=%s fixture=%s\n' "$1" "$(date -u +%FT%TZ)" "$app" "$fixture"
  exit 1
}
run_phase survey on 8978 55578 || survey_on=$?
(( survey_on != 2 )) || halt survey_on
run_phase progress off 8979 55579 || progress_off=$?
(( progress_off != 2 )) || halt progress_off
run_phase progress on 8980 55580 || progress_on=$?
printf 'LEARNER_FINAL survey_on=%s progress_off=%s progress_on=%s app=%s fixture=%s\n' "$survey_on" "$progress_off" "$progress_on" "$app" "$fixture"
(( survey_on == 0 && progress_off == 0 && progress_on == 0 ))
