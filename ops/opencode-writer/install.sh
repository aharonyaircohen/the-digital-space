#!/bin/bash
# Orchestrator only, after merge. No path overrides or unsafe root fixture flags.
set -euo pipefail
[[ $EUID == 0 && $# == 1 && $1 =~ ^[0-9a-f]{40}$ ]] || { echo 'usage (root): install.sh <expected-develop-merge-sha>' >&2; exit 2; }
base=$(cd -- "$(dirname -- "$0")" && pwd)
# Validate source before acquiring the real lock; worker repeats validation while protected.
python3 "$base/p3/installer.py" verify "$1"
source /usr/local/bin/ocdev-run-job
VPS_BACKUP_PACKAGING_LOCK=/run/lock/vps-backup-packaging.lock
OCDEV_BACKUP_LOCK_WAIT_SECONDS=0
acquire_packaging_lock
# Upgrade the existing verified inode; never create a second packaging lock protocol.
flock -xn "$packaging_lock_fd" || { echo 'packaging busy' >&2; exit 3; }
[[ -f /home/ocdev/.job.lock && ! -L /home/ocdev/.job.lock ]] || { echo 'unsafe clone lock' >&2; exit 3; }
exec {clone_fd}<>/home/ocdev/.job.lock
[[ $(stat -Lc '%d:%i' -- "/proc/$$/fd/$clone_fd") == "$(stat -c '%d:%i' -- /home/ocdev/.job.lock)" ]] || exit 3
flock -xn "$clone_fd" || { echo 'clone busy' >&2; exit 3; }
# Parent retains both FDs until worker finishes; worker verifies the inherited lock inodes.
python3 "$base/p3/installer.py" install "$1" "$packaging_lock_fd" "$clone_fd"
