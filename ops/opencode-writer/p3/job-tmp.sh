#!/bin/bash
# Source once per Bash wrapper, then initialize before starting any children.
# Captured path and device/inode are immutable; no scanning or marker-based trust.

_ocw_tmp_remove() {
  local candidate=${1-}
  if [[ -z "$candidate" || "$candidate" != "$_OCW_TMP_PATH" ||
        "$candidate" != "$_OCW_TMP_PREFIX"* || -L "$candidate" || ! -d "$candidate" ]] ||
     [[ $(stat -c '%d:%i' -- "$candidate") != "$_OCW_TMP_ID" ]]; then
    echo 'ocw_job_tmp: refusing unexpected or replaced directory' >&2
    return 1
  fi
  rm -rf -- "$candidate"
}

_ocw_tmp_status() { return "$1"; }

_ocw_tmp_exit() {
  local status=$?
  trap - EXIT
  _ocw_tmp_remove "${JOB_TMP-}" || :
  # Isolate callbacks that exit/fail so they cannot override the job status.
  # The wrapper is exiting; callbacks must not depend on waiting for its children.
  (
    if _ocw_tmp_status "$status"; then
      eval "$_OCW_TMP_PREV_EXIT"
    else
      eval "$_OCW_TMP_PREV_EXIT"
    fi
  ) || :
  exit "$status"
}

_ocw_tmp_signal() {
  local signal=$1 status=$2 child_status=0
  trap '' INT TERM
  if [[ -n ${_OCW_TMP_CHILD-} ]]; then
    kill -s "$signal" -- "$_OCW_TMP_CHILD" 2>/dev/null || :
    wait "$_OCW_TMP_CHILD" 2>/dev/null || child_status=$?
    # Preserve a signal-aware supervisor's documented failure status.
    if (( child_status != 0 )); then status=$child_status; fi
    _OCW_TMP_CHILD=
  fi
  exit "$status"
}

ocw_job_tmp_init() {
  local name=${1-} created identity previous parent canonical suffix
  [[ "$name" =~ ^[A-Za-z0-9_-]{1,80}$ && -z ${_OCW_TMP_PATH+x} ]] || {
    echo 'ocw_job_tmp: invalid name or already initialized' >&2
    return 2
  }
  # Respect an incoming TMPDIR (default /tmp); never assume a historical path.
  # Resolve it to an existing canonical parent before allocation so the guard
  # prefix is a literal path, even when TMPDIR contains symlinks or spaces.
  parent=${TMPDIR:-/tmp}
  [[ -n "$parent" && -d "$parent" ]] || {
    echo 'ocw_job_tmp: missing or unsafe TMPDIR parent' >&2
    return 2
  }
  canonical=$(cd -- "$parent" 2>/dev/null && pwd -P) || return 1
  [[ -n "$canonical" && -d "$canonical" && ! -L "$canonical" ]] || return 1
  [[ "$canonical" == / ]] && canonical=  # avoid a doubled slash in the prefix
  created=$(mktemp -d "$canonical/${name}-XXXXXX") || return 1
  # Never remove an unexpected allocator result, even on initialization failure.
  suffix=${created##*/}
  [[ "$created" == "$canonical/"* && "$created" == "$canonical/${name}-"* &&
     "$suffix" =~ ^"$name"-[A-Za-z0-9]{6}$ && -d "$created" &&
     ! -L "$created" ]] || return 1
  identity=$(stat -c '%d:%i' -- "$created") || return 1
  readonly _OCW_TMP_PATH="$created" _OCW_TMP_PREFIX="$canonical/${name}-" _OCW_TMP_ID="$identity"
  export JOB_TMP="$created" TMPDIR="$created"
  previous=$(trap -p EXIT)
  previous=${previous% EXIT}
  previous=${previous#trap -- }
  # trap -p produces a shell-quoted word; decode exactly that word, not its body.
  if [[ -n "$previous" ]]; then
    eval "_OCW_TMP_PREV_EXIT=$previous"
  else
    _OCW_TMP_PREV_EXIT=
  fi
  readonly _OCW_TMP_PREV_EXIT
  trap '_ocw_tmp_exit' EXIT
  trap '_ocw_tmp_signal INT 130' INT
  trap '_ocw_tmp_signal TERM 143' TERM
}

# Keep the wrapper available for signals. Managed Python children already reap
# their process groups; wait for their teardown before EXIT removes scratch.
ocw_job_tmp_run() {
  local status=0
  # Async Bash children otherwise inherit SIGINT ignored. Reset it before exec.
  env --default-signal=INT,TERM -- "$@" &
  _OCW_TMP_CHILD=$!
  wait "$_OCW_TMP_CHILD" || status=$?
  _OCW_TMP_CHILD=
  return "$status"
}
