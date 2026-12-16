#!/bin/bash
# Restricted SSH forced-command for Intel Mac backup pulls.
# Allows: list, sha256 <name>, send <name> [offset], delete <name>,
# and rsync --server --sender via rrsync -ro of /srv/vps-backups/downloads only.
set -euo pipefail

DOWNLOADS=/srv/vps-backups/downloads
METADATA=/srv/vps-backups/metadata
NAME_RE='^vps-full-[0-9]{8}T[0-9]{6}Z\.tar$'

err() {
  printf '%s\n' "$*" >&2
  exit 1
}

valid_name() {
  [[ "$1" =~ $NAME_RE ]] || return 1
  case "$1" in
    */*|*..*) return 1 ;;
  esac
  return 0
}

safe_file() {
  local name="$1" dir="$2" path real parent
  valid_name "$name" || return 1
  path="$dir/$name"
  [[ -f "$path" && ! -L "$path" ]] || return 1
  real=$(realpath -e "$path") || return 1
  parent=$(realpath -e "$dir") || return 1
  [[ "$real" == "$parent/$name" ]] || return 1
  printf '%s' "$real"
}

in_backup_window() {
  local hm
  hm=$(TZ=Asia/Jerusalem date +%H%M)
  [[ 10#$hm -ge 345 && 10#$hm -lt 430 ]]
}

log_delete() (
  # Best-effort only; the EXIT handler also suppresses all output and failures.
  umask 077
  local log=/srv/ops/logs/backup-pull-gate.log stamp
  [[ -d /srv/ops/logs ]] || mkdir -m 0700 /srv/ops/logs || return 0
  : >> "$log" || return 0
  chown root:root "$log" || return 0
  chmod 0600 "$log" || return 0
  stamp=$(TZ=Asia/Jerusalem date +%Y-%m-%dT%H:%M:%S%:z) || return 0
  printf '%s %s %s\n' "$stamp" "$1" "$2" >> "$log" || return 0
)

cmd=${SSH_ORIGINAL_COMMAND-}
[[ -n "$cmd" ]] || err "no command"

if [[ "$cmd" == rsync\ * ]]; then
  exec /usr/bin/rrsync -ro "$DOWNLOADS"
fi

read -r verb arg1 arg2 arg3 <<<"$cmd"
if [[ "$verb" == delete ]]; then
  delete_result=refused
  delete_log_name=invalid-name
  if valid_name "${arg1:-}"; then
    delete_log_name=$arg1
  fi
  trap 'log_delete "$delete_result" "$delete_log_name" >/dev/null 2>&1 || :' EXIT
fi
[[ -z "${arg3:-}" ]] || err "too many arguments"

case "$verb" in
  list)
    [[ -z "${arg1:-}" ]] || err "list takes no arguments"
    shopt -s nullglob
    for f in "$DOWNLOADS"/vps-full-*.tar; do
      base=$(basename "$f")
      valid_name "$base" || continue
      [[ -f "$f" && ! -L "$f" ]] || continue
      sz=$(stat -c %s "$f")
      mt=$(date -u -d "@$(stat -c %Y "$f")" +%Y-%m-%dT%H:%M:%SZ)
      printf '%s %s %s\n' "$base" "$sz" "$mt"
    done
    ;;
  sha256)
    name=${arg1-}
    [[ -n "$name" && -z "${arg2:-}" ]] || err "usage: sha256 <vps-full-...tar>"
    valid_name "$name" || err "invalid name"
    side="$METADATA/${name}.sha256"
    [[ -f "$side" && ! -L "$side" ]] || err "sha256 sidecar missing"
    exec python3 - "$side" "$name" <<'PY'
import re, sys
path, name = sys.argv[1], sys.argv[2]
text = open(path, "r", encoding="ascii").read().strip().splitlines()
if not text:
    sys.exit("empty sha256 sidecar")
line = text[0].strip()
m = re.fullmatch(r"([0-9a-fA-F]{64})\s+\*?(.+)", line)
if not m or m.group(2) not in (name, "./" + name):
    sys.exit("sha256 sidecar format mismatch")
sys.stdout.write(f"{m.group(1).lower()}  {name}\n")
PY
    ;;
  send)
    name=${arg1-}
    offset=${arg2:-0}
    [[ -n "$name" ]] || err "usage: send <name> [offset]"
    [[ "$offset" =~ ^[0-9]+$ ]] || err "invalid offset"
    path=$(safe_file "$name" "$DOWNLOADS") || err "file not available"
    size=$(stat -c %s "$path")
    if (( 10#$offset > size )); then
      err "offset past end"
    fi
    exec python3 - "$path" "$offset" <<'PY'
import sys
path, offset = sys.argv[1], int(sys.argv[2])
with open(path, "rb") as f:
    f.seek(offset)
    while True:
        chunk = f.read(8 * 1024 * 1024)
        if not chunk:
            break
        sys.stdout.buffer.write(chunk)
        sys.stdout.buffer.flush()
PY
    ;;
  delete)
    name=${arg1-}
    [[ -n "$name" && -z "${arg2:-}" ]] || err "usage: delete <name>"
    valid_name "$name" || err "invalid name"
    if in_backup_window; then
      err "refusing delete during VPS backup window"
    fi
    path="$DOWNLOADS/$name"
    if [[ ! -e "$path" ]]; then
      delete_result=already-absent
      printf 'already-absent\n' >&2
      exit 0
    fi
    real=$(safe_file "$name" "$DOWNLOADS") || err "refusing delete"
    rm -f -- "$real"
    [[ ! -e "$real" ]] || err "delete failed"
    delete_result=deleted
    log_delete "$delete_result" "$name" >/dev/null 2>&1 || :
    trap - EXIT
    printf 'deleted\n' >&2
    ;;
  *)
    err "forbidden command"
    ;;
esac
