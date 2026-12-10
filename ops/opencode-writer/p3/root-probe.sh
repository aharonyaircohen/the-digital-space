#!/bin/bash
# Deliberately small: reuse the installed launcher lock and complete sandbox policy.
set -euo pipefail
source /usr/local/bin/ocdev-run-job
source /usr/local/lib/ocdev-sandbox.sh
[[ $EUID == 0 ]] || { echo 'root required' >&2; exit 2; }
[[ $# == 3 ]] || exit 2
kind=$1 model=$2 unit=$3
[[ $unit =~ ^ocdev-probe-[0-9a-f]{32}$ ]] || exit 2
case $kind in
 catalog) cmd_str="/home/ocdev/.opencode/bin/opencode --standalone models" ;;
 probe)
  [[ $model == opencode/big-pickle || $model =~ ^opencode/[A-Za-z0-9._-]+-free$ ]] || exit 2
  # shell-safe single-quoted prompt
  cmd_str="/home/ocdev/.opencode/bin/opencode --standalone run --format json --model $(printf '%q' "$model") 'Reply with exactly KOD_PROBE_OK. Answer only; do not use tools.'"
  ;;
 *) exit 2 ;;
esac
VPS_BACKUP_PACKAGING_LOCK=/run/lock/vps-backup-packaging.lock
OCDEV_BACKUP_LOCK_WAIT_SECONDS=0
acquire_packaging_lock
[[ -f /home/ocdev/.job.lock && ! -L /home/ocdev/.job.lock ]] || { echo 'unsafe clone lock' >&2; exit 3; }
exec {clone_fd}<>/home/ocdev/.job.lock
[[ $(stat -Lc '%d:%i' -- "/proc/$$/fd/$clone_fd") == "$(stat -c '%d:%i' -- /home/ocdev/.job.lock)" ]] || exit 3
flock -xn "$clone_fd" || { echo 'clone busy' >&2; exit 3; }
# systemd provides an external stop boundary if the Python parent is killed.
# Create ocdev-owned temp dir inside unit namespace (PrivateTmp) via job-tmp helper.
# No exec: the shell must stay alive so the job-tmp EXIT trap cleans JOB_TMP.
systemd-run --unit="$unit" --uid=ocdev --gid=ocdev \
 --collect --wait --pipe "${OCDEV_PROPERTIES[@]}" -p RuntimeMaxSec=25 -p TimeoutStopSec=3 \
 /usr/bin/env -i HOME=/home/ocdev USER=ocdev LOGNAME=ocdev \
 PATH=/home/ocdev/.opencode/bin:/usr/bin:/bin NO_COLOR=1 OCDEV_SANDBOX=1 \
 /bin/bash -c 'set -e; source /home/ocdev/bin/job-tmp.sh; ocw_job_tmp_init "$1"; ocw_job_tmp_run /usr/bin/timeout --signal=TERM --kill-after=3 25 '"$cmd_str" -- "$unit" \
 {packaging_lock_fd}>&- {clone_fd}>&-
