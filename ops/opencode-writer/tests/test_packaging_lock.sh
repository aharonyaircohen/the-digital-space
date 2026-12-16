#!/bin/bash
# Reuse the existing definitions-only harness; never start an actual unit.
set -euo pipefail
source_dir=$(cd -- "$(dirname -- "$0")/../sandbox" && pwd)
fixture_dir=$(mktemp -d /tmp/kod113-packaging-XXXXXX)
python3 - "$source_dir" "$fixture_dir" <<'PY'
from pathlib import Path
import shlex
import sys
source, fixture = map(Path, sys.argv[1:])
text = (source / 'ocdev-run-job').read_text()
old = 'source /usr/local/lib/ocdev-sandbox.sh'
assert text.count(old) == 1
(fixture / 'launcher').write_text(text.replace(old, 'source ' + shlex.quote(str(source / 'ocdev-sandbox.sh'))))
PY
bash /srv/ops/tests/test-ocdev-run-job-lock.sh "$fixture_dir/launcher"
