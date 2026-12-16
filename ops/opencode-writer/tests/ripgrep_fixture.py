#!/usr/bin/env python3
"""Deterministic offline fixture helpers for the pinned rg provisioner tests.

This module only writes retained scratch under TMPDIR. It never deletes, never
uses the network or a model, and never touches production files, services or
settings. The generated pins are deliberately kept separate from the immutable
known production pins so no test ever asserts that a fixture equals production.
"""
from __future__ import annotations

import gzip
import hashlib
import io
from pathlib import Path
import tarfile

# Immutable known production pins (the real VPS archive/resolver values).
PRODUCTION_ARCHIVE_SHA = '1c9297be4a084eea7ecaedf93eb03d058d6faae29bbc57ecdaf5063921491599'
PRODUCTION_BINARY_SHA = 'ebeaf56f8a25e102e9419933423738b3a2a613a444fd749d695e15eba53f71f2'
PRODUCTION_MEMBER = 'ripgrep-15.1.0-x86_64-unknown-linux-musl/rg'

# Executable stub: the retained resolver contract invokes `<rg> --json PATTERN FILE`.
# It emits one JSON match event per matching line and stays silent with exit 1
# when nothing matches, which is the --json behavior the contract relies on.
STUB_SOURCE = b'''#!/usr/bin/env python3
"""Offline ripgrep stub: `rg --json PATTERN FILE...`."""
import json
import sys

args = sys.argv[1:]
json_mode = "--json" in args
args = [arg for arg in args if arg != "--json"]
pattern = args[0]
files = args[1:]
status = 1
for name in files:
    try:
        with open(name, "r", encoding="utf-8") as stream:
            for number, line in enumerate(stream, 1):
                if pattern in line:
                    status = 0
                    if json_mode:
                        event = {
                            "type": "match",
                            "data": {
                                "path": {"text": name},
                                "lines": {"text": line.rstrip()},
                                "line_number": number,
                                "absolute_offset": 0,
                                "submatches": [
                                    {"match": {"text": pattern}, "start": 0,
                                     "end": len(pattern)}
                                ],
                            },
                        }
                        print(json.dumps(event, separators=(",", ":")))
                    else:
                        sys.stdout.write(f"{name}:{line}")
    except OSError:
        continue
sys.exit(status)
'''


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def deterministic_tar_gz(payload: bytes, member: str) -> bytes:
    """One regular 0755 member with fixed gzip mtime and fixed tar metadata."""
    sink = io.BytesIO()
    with gzip.GzipFile(filename='', mode='wb', fileobj=sink, mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode='w', format=tarfile.USTAR_FORMAT) as tar:
            info = tarfile.TarInfo(member)
            info.size = len(payload)
            info.mode = 0o755
            info.mtime = 0
            info.uid = 0
            info.gid = 0
            info.uname = ''
            info.gname = ''
            tar.addfile(info, io.BytesIO(payload))
    return sink.getvalue()


def build_fixture(production_source: Path, scratch_root: Path):
    """Write the generated archive and pinned test copy into retained scratch.

    Returns (archive_path, test_provisioner_path, archive_sha, binary_sha, member).
    The TEST COPY carries fixture pins so the in-process module and every CLI
    subprocess resolve the same boundary without runtime constant patching.
    """
    archive_bytes = deterministic_tar_gz(STUB_SOURCE, PRODUCTION_MEMBER)
    archive_sha = sha256(archive_bytes)
    binary_sha = sha256(STUB_SOURCE)
    archive_path = scratch_root / 'ripgrep-fixture.tar.gz'
    archive_path.write_bytes(archive_bytes)

    source = production_source.read_text(encoding='utf-8')
    for known, fixture in ((PRODUCTION_ARCHIVE_SHA, archive_sha),
                           (PRODUCTION_BINARY_SHA, binary_sha)):
        if source.count(known) != 1:
            raise RuntimeError(f'production pin missing or duplicated: {known}')
        source = source.replace(known, fixture)
    provisioner = scratch_root / 'provision-ripgrep-fixture.py'
    provisioner.write_text(source, encoding='utf-8')
    provisioner.chmod(0o755)
    return archive_path, provisioner, archive_sha, binary_sha, PRODUCTION_MEMBER
