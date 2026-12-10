#!/bin/bash
# Install writer-supervisor.py beside this entry point inside the sandbox.
set -euo pipefail
umask 027
export HOME=/home/ocdev PATH=/home/ocdev/.opencode/bin:/usr/bin:/bin NO_COLOR=1 GIT_TERMINAL_PROMPT=0 LC_ALL=C
export GIT_CONFIG_GLOBAL=/home/ocdev/.gitconfig GIT_CONFIG_NOSYSTEM=1
exec python3 "$(dirname -- "$(readlink -f -- "$0")")/writer-supervisor.py" "$@"
