#!/bin/bash
# job-tmp.sh: reusable sourced helper for per-job temp lifecycle.
# Source from bash wrappers. Provides: ocw_job_tmp_init <validated-job-name>
# Allocates JOB_TMP=$(mktemp -d /tmp/<name>-XXXXXX), exports TMPDIR, registers
# EXIT cleanup that deletes ONLY the exact owned directory with strict guards.

if [[ -z "${_OCW_CLEANUP_STACK+x}" ]]; then
  _OCW_CLEANUP_STACK=()
fi

_ocw_cleanup_run() {
  local __ocw_st=$?
  local __ocw_i
  for ((__ocw_i=${#_OCW_CLEANUP_STACK[@]}-1; __ocw_i>=0; __ocw_i--)); do
    local __ocw_entry="${_OCW_CLEANUP_STACK[$__ocw_i]}"
    local __ocw_path="${__ocw_entry%%|*}"
    local __ocw_prefix="${__ocw_entry#*|}"
    if [[ -z "$__ocw_path" ]]; then
      echo "ocw_job_tmp: refusing to remove (empty path)" >&2
      continue
    fi
    if [[ "$__ocw_path" != "$__ocw_prefix"* ]]; then
      echo "ocw_job_tmp: refusing to remove (bad prefix): $__ocw_path" >&2
      continue
    fi
    # Must look like the captured mktemp-created path (prefix + 6+ random chars).
    local __ocw_suffix="${__ocw_path#"$__ocw_prefix"}"
    if [[ -z "$__ocw_suffix" || ! "$__ocw_suffix" =~ ^[A-Za-z0-9._-]{6,}$ ]]; then
      echo "ocw_job_tmp: refusing to remove (not captured created path): $__ocw_path" >&2
      continue
    fi
    if [[ ! -e "$__ocw_path" && ! -L "$__ocw_path" ]]; then
      :
    elif [[ -L "$__ocw_path" ]]; then
      echo "ocw_job_tmp: refusing to remove symlink: $__ocw_path" >&2
    elif [[ ! -d "$__ocw_path" ]]; then
      echo "ocw_job_tmp: refusing to remove non-directory: $__ocw_path" >&2
    elif [[ ! -f "$__ocw_path/.ocw-owned" ]]; then
      echo "ocw_job_tmp: refusing to remove (not captured created path): $__ocw_path" >&2
    else
      rm -rf -- "$__ocw_path"
    fi
  done
  return $__ocw_st
}

_ocw_exit_trap() {
  local __ocw_st=$?
  _ocw_cleanup_run
  # call previous trap if any
  if [[ -n "${_OCW_PREV_EXIT_TRAP_CMD+x}" && -n "$_OCW_PREV_EXIT_TRAP_CMD" ]]; then
    eval "$_OCW_PREV_EXIT_TRAP_CMD"
  fi
  return $__ocw_st
}

if [[ -z "${_OCW_EXIT_TRAP_INSTALLED+x}" ]]; then
  # capture previous EXIT trap
  _OCW_PREV_EXIT_TRAP_CMD=""
  prev_trap=$(trap -p EXIT 2>/dev/null || true)
  if [[ -n "$prev_trap" ]]; then
    # extract command between single quotes: trap -- 'cmd' EXIT
    _OCW_PREV_EXIT_TRAP_CMD=$(printf '%s\n' "$prev_trap" | sed -n "s/^trap -- '\(.*\)' EXIT$/\1/p")
    if [[ -z "$_OCW_PREV_EXIT_TRAP_CMD" ]]; then
      # try double quotes form? less common
      _OCW_PREV_EXIT_TRAP_CMD=$(printf '%s\n' "$prev_trap" | sed -n 's/^trap -- "\(.*\)" EXIT$/\1/p')
    fi
  fi
  trap '_ocw_exit_trap' EXIT
  _OCW_EXIT_TRAP_INSTALLED=1
fi

_ocw_sig_trap() {
  local sig="$1"
  _ocw_cleanup_run
  if [[ -n "${_OCW_PREV_EXIT_TRAP_CMD+x}" && -n "$_OCW_PREV_EXIT_TRAP_CMD" ]]; then
    eval "$_OCW_PREV_EXIT_TRAP_CMD" || true
  fi
  if [[ "$sig" == "INT" ]]; then
    exit 130
  elif [[ "$sig" == "TERM" ]]; then
    exit 143
  else
    exit 1
  fi
}

trap '_ocw_sig_trap INT' INT
trap '_ocw_sig_trap TERM' TERM

ocw_job_tmp_init() {
  local jobname="${1:-}"
  if [[ -z "$jobname" ]]; then
    echo "ocw_job_tmp_init: job name required" >&2
    return 2
  fi
  if [[ ! "$jobname" =~ ^[A-Za-z0-9_-]{1,80}$ ]]; then
    echo "ocw_job_tmp_init: invalid job name: $jobname" >&2
    return 2
  fi
  local prefix="/tmp/${jobname}-"
  local created
  created="$(mktemp -d "${prefix}XXXXXX")" || {
    echo "ocw_job_tmp_init: mktemp failed for prefix $prefix" >&2
    return 1
  }
  if [[ -z "$created" || "$created" != "$prefix"* ]]; then
    echo "ocw_job_tmp_init: created path unexpected: $created" >&2
    rm -rf -- "$created" 2>/dev/null || true
    return 1
  fi
  if [[ -L "$created" || ! -d "$created" ]]; then
    echo "ocw_job_tmp_init: created path is not a real directory: $created" >&2
    rm -rf -- "$created" 2>/dev/null || true
    return 1
  fi
  # ownership marker proves this exact dir was created by this helper
  : > "$created/.ocw-owned"
  export JOB_TMP="$created"
  export TMPDIR="$JOB_TMP"
  _OCW_CLEANUP_STACK+=("${JOB_TMP}|${prefix}")
  return 0
}
