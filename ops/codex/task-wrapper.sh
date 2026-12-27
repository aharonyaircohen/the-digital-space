#!/bin/bash
# Sourced helpers. Callers own TMPDIR; this module never removes it.
_tw_py() { printf '%s' "${TW_WRAPPER_PY:-$(dirname "${BASH_SOURCE[0]}")/task-wrapper.py}"; }

# Pipe every file read (including rules, briefs and logs) through this filter.
tw_mask() { python3 "$(_tw_py)" mask; }

tw_fresh_session() {
  local log=$1 out=$2 timeout=$3
  shift 3
  [[ ${1-} == -- ]] && shift
  export HOME=/root
  ( set -o pipefail
    if [[ -n ${TW_PROMPT_FILE:-} ]]; then
      tw_mask < "$TW_PROMPT_FILE"
    else
      tw_mask
    fi | python3 "$(_tw_py)" safe-run --out-dir "$out" --timeout "$timeout" -- "$@"
  ) >> "$log" 2>&1
}

tw_decision_field() {
  python3 -c 'import json,sys; v=json.load(sys.stdin).get(sys.argv[1]); print(v if isinstance(v,str) else json.dumps(v))' "$1"
}

# LOG PHASE STARTED STATE INTERVAL BUDGET PHASE_TIMEOUT STATUS -- COMMAND...
# COMMAND must emit Codex --json events. Prompts can use TW_PROMPT_FILE and '-';
# the input file is reopened for every fresh attempt. No resume/continue flags.
tw_run_loop() {
  local log=$1 phase=$2 started=$3 state=$4 interval=$5 budget=$6 limit=$7 status=$8
  shift 8
  [[ ${1-} == -- ]] && shift
  [[ $started =~ ^[0-9]+$ && $budget =~ ^[0-9]+$ && $limit =~ ^[0-9]+$ ]] || return 2
  local marker_rc=0
  python3 "$(_tw_py)" phase-done --status-file "$status" --phase "$phase" || marker_rc=$?
  (( marker_rc == 0 )) && return 0
  (( marker_rc == 1 )) || return "$marker_rc"
  local attempt out decision retry wait now remaining rc sequence=0
  while :; do
    now=$(date +%s)
    remaining=$((budget - (now - started)))
    (( remaining > 0 )) || return 124
    attempt=$((limit < remaining ? limit : remaining))
    (( attempt > 0 )) || return 2
    out="$state/run-$now-$sequence"
    sequence=$((sequence + 1))
    mkdir -p "$out" || return 2
    rc=0
    tw_fresh_session "$log" "$out" "$attempt" -- "$@" || rc=$?
    # Inspect only this attempt's structured stdout; the accumulated human log
    # and echoed marker strings can never supply phase completion or retries.
    now=$(date +%s)
    decision=$(python3 "$(_tw_py)" inspect --log "$out/stdout.txt" \
      --phase "$phase" --status-file "$status" --exit-code "$rc" \
      --started-at "$started" --now "$now" --interval "$interval" --budget "$budget") || return 2
    [[ $(tw_decision_field phaseDone <<<"$decision") == true ]] && return 0
    retry=$(tw_decision_field retry <<<"$decision")
    if [[ $retry != true ]]; then
      (( rc != 0 )) && return "$rc"
      return 1  # a successful process without its phase marker is incomplete
    fi
    wait=$(tw_decision_field waitSeconds <<<"$decision")
    sleep "$wait" || return 2
  done
}
