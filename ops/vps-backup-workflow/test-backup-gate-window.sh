#!/bin/bash
# Regression test for in_backup_window in the VPS backup-pull gate.
#
# Bug: the old implementation compared "$hm" arithmetically without a 10#
# prefix, so values such as 0345, 0429, 0559, 0610, 0813 were interpreted as
# octal (or rejected as invalid octal), printing "value too great for base"
# and mis-evaluating the 03:45 <= t < 04:30 Asia/Jerusalem window.
#
# Safety: this test never sources or executes the gate script. It only reads
# the file with awk, strictly extracts the single in_backup_window function,
# evaluates that function text alone, and stubs `date`. Extraction refuses
# anything that is not structurally a plain function definition (exact header
# at column 0, only indented/empty body lines, exact column-0 closing brace,
# at most 30 lines, and a strict body allowlist); nothing is eval'd unless
# that validation passes. No
# ssh/rm/realpath/delete/list/send path is ever reached.
# The whole-file scan is best-effort protection against accidental or exotic
# redefinition in a root-owned script. The real guarantee is that this test
# never sources or executes the gate file, only evals validated function text.
#
# Usage: test-backup-gate-window.sh [path-to-gate-script]
#        (default: /srv/ops/bin/backup-pull-gate.sh)

set -u

script=${1:-/srv/ops/bin/backup-pull-gate.sh}

if [[ ! -f "$script" || ! -r "$script" ]]; then
  printf 'ERROR: gate script not found or not readable: %s\n' "$script" >&2
  exit 2
fi

# --- Strict extraction of ONLY in_backup_window -----------------------------
# Rules enforced by the awk below:
#   * scan the whole file first: exactly one column-0 exact header; every
#     other mention of the full name must trim to "if in_backup_window; then";
#   * refuse every line ending in a backslash, and outside the function refuse
#     either name fragment (in_backup or backup_window) except that exact call;
#   * every body line must be empty or start with a space/tab;
#   * the function ends at the first column-0 line starting with "}", and
#     that line must be exactly "}";
#   * any other column-0 line, an indented "}", or more than 30 lines total
#     aborts with exit 2.
#   * after leading whitespace is trimmed, body lines must be empty, comments,
#     "local hm", the exact date assignment, or one [[ ]] test containing only
#     decimal digits, spaces, comparison/logical tokens, 10#, and $hm references.
# On any violation the caller exits 2 without eval'ing a single byte.
extract_in_backup_window() {
  local file=$1
  awk '
    {
      line = $0
      sub(/^[[:space:]]+/, "", line)
      sub(/[[:space:]]+$/, "", line)
      call = (line == "if in_backup_window; then")
      if (substr($0, length($0), 1) == "\\") bad = 1
      if ($0 == "in_backup_window() {") {
        headers++
        inside = 1
      } else {
        if (index($0, "in_backup_window") && !call) bad = 1
        if (!inside && !call &&
            (index($0, "in_backup") || index($0, "backup_window"))) bad = 1
        if ($0 == "}") inside = 0
      }
    }
    END {
      if (headers != 1 || bad) {
        print "ERROR: whole-file name/continuation scan refused gate script" > "/dev/stderr"
        exit 2
      }
    }
  ' "$file" || return 2

  awk '
    BEGIN { seen = 0; inside = 0; closed = 0; total = 0; bad = 0; tests = 0 }
    {
      if (!inside) {
        if ($0 == "in_backup_window() {") {
          seen++
          if (seen > 1) {
            print "ERROR: multiple in_backup_window definitions" > "/dev/stderr"
            bad = 1
            exit 2
          }
          inside = 1
          total = 1
          print
        }
        next
      }

      total++
      if (total > 30) {
        print "ERROR: in_backup_window extraction is longer than 30 lines" > "/dev/stderr"
        bad = 1
        exit 2
      }
      if ($0 == "}") {
        print
        inside = 0
        closed = 1
        next
      }
      if ($0 ~ /^}/) {
        printf "ERROR: malformed column-0 brace line in in_backup_window: %s\n", $0 > "/dev/stderr"
        bad = 1
        exit 2
      }
      if ($0 == "in_backup_window() {") {
        print "ERROR: multiple in_backup_window definitions" > "/dev/stderr"
        bad = 1
        exit 2
      }
      if ($0 ~ /^[^[:blank:]]/) {
        printf "ERROR: unexpected column-0 line inside in_backup_window: %s\n", $0 > "/dev/stderr"
        bad = 1
        exit 2
      }
      if ($0 ~ /^[[:blank:]]+}/) {
        printf "ERROR: indented closing brace inside in_backup_window: %s\n", $0 > "/dev/stderr"
        bad = 1
        exit 2
      }
      body = $0
      sub(/^[[:blank:]]+/, "", body)
      allowed = (body == "" || body == "local hm" || body ~ /^#/ ||
                 body == "hm=$(TZ=Asia/Jerusalem date +%H%M)")
      if (body ~ /^\[\[ .+ \]\]$/) {
        expr = substr(body, 4, length(body) - 6)
        if (expr ~ /^([0-9 ]|-ge|-lt|-gt|-le|-eq|-ne|&&|\|\||10#|\$hm|"\$hm")+$/) {
          tests++
          allowed = (tests == 1)
        }
      }
      if (!allowed) {
        printf "ERROR: disallowed body line in in_backup_window: %s\n", $0 > "/dev/stderr"
        bad = 1
        exit 2
      }
      print
    }
    END {
      if (bad) exit 2
      if (seen == 0) {
        print "ERROR: in_backup_window function not found" > "/dev/stderr"
        exit 2
      }
      if (!closed) {
        print "ERROR: in_backup_window has no column-0 closing brace" > "/dev/stderr"
        exit 2
      }
    }
  ' "$file"
}

fn_text=$(extract_in_backup_window "$script")
extract_rc=$?

if (( extract_rc != 0 )) || [[ -z "$fn_text" ]]; then
  printf 'ERROR: failed to extract in_backup_window from %s (extractor rc=%d)\n' \
    "$script" "$extract_rc" >&2
  exit 2
fi

eval "$fn_text"

if ! declare -F in_backup_window >/dev/null; then
  printf 'ERROR: extracted text did not define in_backup_window\n' >&2
  exit 2
fi

# --- Stub date AFTER evaluating the function -------------------------------
# in_backup_window calls: TZ=Asia/Jerusalem date +%H%M
# Return FAKE_HM for exactly that call; fail loudly on anything else.
date() {
  if (( $# == 1 )) && [[ $1 == '+%H%M' ]]; then
    printf '%s\n' "${FAKE_HM:?FAKE_HM is not set}"
    return 0
  fi
  printf 'FATAL: date stub called with unsupported arguments:' >&2
  local arg
  for arg in "$@"; do
    printf ' %q' "$arg" >&2
  done
  printf '\n' >&2
  return 99
}

# --- Cases: HHMM:yes|no (expected in_backup_window result) ------------------
cases=(
  0000:no
  0344:no
  0345:yes
  0359:yes
  0400:yes
  0429:yes
  0430:no
  0559:no
  0610:no
  0813:no
  1200:no
  2359:no
  0008:no
  0009:no
  0345:yes
)

pass=0
fail=0

run_case() {
  local hm=$1 expected=$2 err rc actual

  # Run only the extracted function in a subshell; capture stderr exactly.
  # The sentinel is appended after the function output and stripped again, so
  # trailing newlines on stderr survive (command substitution would otherwise
  # delete them) while the function's exit status is preserved.
  err=$( { FAKE_HM=$hm; in_backup_window; } 2>&1 >/dev/null; rc=$?; printf '\001'; exit "$rc" )
  rc=$?
  err=${err%$'\001'}

  if (( rc == 0 )); then actual=yes; else actual=no; fi

  if [[ $actual == "$expected" && -z $err ]]; then
    printf 'PASS  %s expected=%s actual=%s stderr=empty\n' \
      "$hm" "$expected" "$actual"
    pass=$((pass + 1))
  else
    printf 'FAIL  %s expected=%s actual=%s stderr=%q\n' \
      "$hm" "$expected" "$actual" "$err"
    fail=$((fail + 1))
  fi
}

printf 'Testing in_backup_window from: %s\n\n' "$script"

for entry in "${cases[@]}"; do
  run_case "${entry%%:*}" "${entry##*:}"
done

# --- Extractor self-tests ---------------------------------------------------
# Fixtures are passed ONLY to the extractor, never to eval or a child script.
# Even if validation regresses, these checks cannot execute fixture commands.
scratch=$(mktemp -d) || exit 2
cleanup_fixtures() {
  rm -f -- "$scratch/gate-indented-close.sh" "$scratch/gate-two-defs.sh" \
    "$scratch/gate-inline-close.sh" "$scratch/gate-one-line-def.sh" \
    "$scratch/gate-spaced-def.sh" "$scratch/gate-function-def.sh" \
    "$scratch/gate-quoted-def.sh" "$scratch/gate-split-def.sh" \
    "$scratch/gate-mention-def.sh" "$scratch/gate-comment-def.sh" \
    "$scratch/gate-fragment-def.sh" "$scratch/gate-fragment-tail-def.sh" \
    "$scratch/gate-continuation-def.sh"
  rmdir -- "$scratch"
}
trap cleanup_fixtures EXIT

cat > "$scratch/gate-indented-close.sh" <<EOF
#!/bin/bash
in_backup_window() {
  local hm
  hm=\$(TZ=Asia/Jerusalem date +%H%M)
  }
touch $scratch/PWNED
}
EOF

cat > "$scratch/gate-two-defs.sh" <<'EOF'
#!/bin/bash
in_backup_window() {
  local hm
  hm=$(TZ=Asia/Jerusalem date +%H%M)
  [[ "$hm" -ge 345 && "$hm" -lt 430 ]]
}
in_backup_window() {
  local hm
  hm=$(TZ=Asia/Jerusalem date +%H%M)
  [[ "$hm" -ge 345 && "$hm" -lt 430 ]]
}
EOF

cat > "$scratch/gate-inline-close.sh" <<'EOF'
in_backup_window() {
  :; }; printf 'TOP_LEVEL_EXECUTED\n'; harmless_extra() {
  :
}
EOF

# Each refused form follows a valid, allowlisted definition. Only the
# extractor reads these fixtures; their function bodies are never executed.
for form in one-line spaced function quoted split mention comment fragment fragment-tail continuation; do
  cat > "$scratch/gate-$form-def.sh" <<'EOF'
in_backup_window() {
  local hm
  hm=$(TZ=Asia/Jerusalem date +%H%M)
  [[ "$hm" -ge 345 && "$hm" -lt 430 ]]
}
EOF
  case $form in
    one-line) printf '%s\n' 'in_backup_window() { return 1; }' ;;
    spaced) printf '%s\n' 'in_backup_window () { return 1; }' ;;
    function) printf '%s\n' 'function in_backup_window { return 1; }' ;;
    quoted) printf '%s\n' '"in_backup_window"() { return 1; }' ;;
    split) printf '%s\n' 'in_back\' 'up_window() { return 1; }' ;;
    mention) printf '%s\n' 'echo in_backup_window' ;;
    comment) printf '%s\n' '# in_backup_window() { return 1; }' ;;
    fragment) printf '%s\n' 'in_backup""_window() { return 1; }' ;;
    fragment-tail) printf '%s\n' 'in_""backup_window() { return 1; }' ;;
    continuation) printf '%s\n' '# unrelated trailing backslash \' ;;
  esac >> "$scratch/gate-$form-def.sh"
done

fixture_output=$(extract_in_backup_window "$scratch/gate-indented-close.sh" 2>&1)
rc=$?
if (( rc == 2 )) && [[ ! -e "$scratch/PWNED" ]]; then
  printf 'PASS  extractor self-test: indented close + top-level command refused (exit 2, no PWNED)\n'
  pass=$((pass + 1))
else
  pwned=absent
  [[ -e "$scratch/PWNED" ]] && pwned=present
  printf 'FAIL  extractor self-test: indented close + top-level command (rc=%d, PWNED=%s)\n' \
    "$rc" "$pwned"
  fail=$((fail + 1))
fi

fixture_output=$(extract_in_backup_window "$scratch/gate-two-defs.sh" 2>&1)
rc=$?
if (( rc == 2 )); then
  printf 'PASS  extractor self-test: duplicate definition refused (exit 2)\n'
  pass=$((pass + 1))
else
  printf 'FAIL  extractor self-test: duplicate definition expected exit 2, got %d\n' "$rc"
  fail=$((fail + 1))
fi

fixture_output=$(extract_in_backup_window "$scratch/gate-inline-close.sh" 2>&1)
rc=$?
if (( rc == 2 )) && [[ $'\n'"$fixture_output"$'\n' != *$'\nTOP_LEVEL_EXECUTED\n'* ]]; then
  printf 'PASS  extractor self-test: inline close + top-level command refused (exit 2, no TOP_LEVEL_EXECUTED marker)\n'
  pass=$((pass + 1))
else
  printf 'FAIL  extractor self-test: inline close + top-level command (rc=%d, output=%q)\n' \
    "$rc" "$fixture_output"
  fail=$((fail + 1))
fi

for form in one-line spaced function quoted split mention comment fragment fragment-tail continuation; do
  fixture_output=$(extract_in_backup_window "$scratch/gate-$form-def.sh" 2>&1)
  rc=$?
  if (( rc == 2 )); then
    printf 'PASS  extractor self-test: %s form refused (exit 2)\n' "$form"
    pass=$((pass + 1))
  else
    printf 'FAIL  extractor self-test: %s form expected exit 2, got %d\n' "$form" "$rc"
    fail=$((fail + 1))
  fi
done

printf '\nSummary: %d passed, %d failed, %d total\n' \
  "$pass" "$fail" "$((pass + fail))"

if (( fail == 0 )); then
  printf 'RESULT: ALL TESTS PASSED\n'
  exit 0
fi

printf 'RESULT: TESTS FAILED\n'
exit 1
